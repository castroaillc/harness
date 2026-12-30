import { hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createMCPClient, type McpProviderMetadata } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport as StdioTransport } from "@ai-sdk/mcp/mcp-stdio";
import type { GenericToolApprovalFunction, ToolSet } from "ai";
import type { Request } from "express";
import { z } from "zod";
import { env } from "../lib/env.js";
import { HttpError } from "../lib/http.js";
import { getAuth } from "../middleware/auth.js";

const configSchema = z.object({
    mcpServers: z.record(
        z.string().regex(/^[\w-]+$/),
        z.strictObject({
            /** Shown to the user. */
            name: z.string(),
            command: z.string(),
            args: z.array(z.string()).default([]),
            env: z.record(z.string(), z.string()).default({}),
            /** Variables of this process that the server also gets. It sees no others, so our secrets stay here. */
            passEnv: z.array(z.string()).optional(),
            /** Added to the instructions that the server itself gives the model. */
            instructions: z.string().optional(),
            /**
             * The only tools the model gets. Small models do better with few of them.
             * `fixedInput` overrides what the model sends.
             */
            tools: z.record(z.string(), z.strictObject({ fixedInput: z.record(z.string(), z.json()).optional() })),
        }),
    ),
});

/** Servers are only ever defined here, never by users: each one is a command that runs on this machine. */
export const { mcpServers } = configSchema.parse(
    JSON.parse(readFileSync(new URL("../../mcp.json", import.meta.url), "utf8")),
);

/** "*" allows every account. */
const canUseTools = (user: { email: string }): boolean =>
    env.TOOLS_ALLOWED_EMAILS.includes("*") || env.TOOLS_ALLOWED_EMAILS.includes(user.email);

export function listToolServers(user: { email: string }) {
    if (!canUseTools(user)) return [];
    return Object.entries(mcpServers).map(([id, { name }]) => ({ id, name }));
}

export type ToolServer = Awaited<ReturnType<typeof startToolServer>>;

/** Starts an MCP server and returns its allowed tools. Call `close` when done. */
export async function startToolServer(id: string) {
    const config = Object.hasOwn(mcpServers, id) ? mcpServers[id] : undefined;
    if (!config) throw new HttpError(404, "Tool server not found");

    const client = await createMCPClient({
        // The transport passes on only basic variables such as PATH, so our secrets stay here
        transport: new StdioTransport({
            command: config.command,
            args: config.args,
            env: {
                ...Object.fromEntries((config.passEnv ?? []).flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
                ...config.env,
            },
            stderr: "ignore",
        }),
    });
    try {
        const available = await client.tools();
        const tools: ToolSet = {};
        for (const [name, { fixedInput }] of Object.entries(config.tools)) {
            const tool = available[name];
            if (!tool) throw new Error(`${id} has no tool called ${name}`);
            tools[name] = fixedInput
                ? { ...tool, execute: (input, options) => tool.execute({ ...(input as object), ...fixedInput }, options) }
                : tool;
        }
        const instructions = [client.instructions, config.instructions].filter(Boolean).join("\n\n");
        return { tools, instructions, close: () => client.close() };
    } catch (error) {
        await client.close();
        throw error;
    }
}

/** Starts a tool server for the signed-in user, if they may use it. */
export async function openToolServer(req: Request, id: string): Promise<ToolServer> {
    if (!canUseTools(getAuth(req).user)) throw new HttpError(403, "Your account can't use tools on this server");
    try {
        return await startToolServer(id);
    } catch (error) {
        if (error instanceof HttpError) throw error;
        req.log.error({ err: error, toolServer: id }, "Starting a tool server failed");
        throw new HttpError(422, `Couldn't start the ${mcpServers[id]?.name} tools. The server's logs say why.`);
    }
}

/** Tools the server marks as read-only run by themselves. The user has to approve everything else. */
export const toolApproval: GenericToolApprovalFunction<ToolSet, Record<string, unknown>, Record<string, unknown>> = ({ toolCall }) => {
    const metadata = toolCall.toolMetadata as McpProviderMetadata | undefined;
    return metadata?.annotations?.readOnlyHint === true ? "not-applicable" : "user-approval";
};

/** Signs approval requests, so a client can't approve something it was never asked about, or as someone else. */
export function getApprovalSecret(userId: string): Uint8Array {
    const key = Buffer.from(env.ENCRYPTION_KEY, "base64");
    return new Uint8Array(hkdfSync("sha256", key, "", `tool-approval:${userId}`, 32));
}
