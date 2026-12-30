import { Router, type Request } from "express";
import { z } from "zod";
import { HttpError, parseInput } from "../lib/http.js";
import { chatMessagesSchema, streamChat } from "../llm/chat.js";
import {
    createConnection,
    deleteConnection,
    ensureDockerConnection,
    getConnection,
    listConnections,
    toPublicConnection,
    toSettings,
    updateConnection,
} from "../llm/connections.js";
import { describeProviderError, toLogFields } from "../llm/errors.js";
import {
    getProvider,
    isAvailable,
    listModels,
    listProviders,
    providerIds,
    type ProviderSettings,
} from "../llm/providers.js";
import { env } from "../lib/env.js";
import { listToolServers } from "../llm/tools.js";
import { getAuth, requireAuth } from "../middleware/auth.js";

export const llmRouter: Router = Router();

llmRouter.use(requireAuth);

const apiKeySchema = z.string().trim().min(1).max(500);
const nameSchema = z.string().trim().min(1).max(100);
const modelSchema = z.string().trim().min(1).max(200);

const baseUrlSchema = z
    .url({ protocol: /^https?$/ })
    .max(500)
    .refine((value) => {
        const url = new URL(value);
        return !url.username && !url.password && !url.search && !url.hash;
    }, "Use a plain URL without a username, password or query")
    .transform((value) => value.replace(/\/+$/, ""));

const settingsSchema = z
    .strictObject({
        provider: z.enum(providerIds),
        baseUrl: baseUrlSchema.optional(),
        apiKey: apiKeySchema.optional(),
    })
    .transform((input, ctx): ProviderSettings => {
        const info = getProvider(input.provider);
        const fail = (path: string, message: string) => {
            ctx.addIssue({ code: "custom", path: [path], message });
            return z.NEVER;
        };
        if (!isAvailable(input.provider)) return fail("provider", "This provider is turned off on this server");
        if (info.apiKey === "required" && !input.apiKey) return fail("apiKey", "Enter an API key");

        const settings = { provider: input.provider, apiKey: info.apiKey === "none" ? null : (input.apiKey ?? null) };
        // Users can't choose this address, so it also works where custom URLs are off
        if (input.provider === "docker") return { ...settings, baseUrl: env.DOCKER_MODEL_URL };
        if (info.defaultBaseUrl === null) return { ...settings, baseUrl: null };

        const baseUrl = input.baseUrl ?? info.defaultBaseUrl;
        if (!baseUrl) return fail("baseUrl", "Enter a URL");
        // People often leave out /v1 for local servers
        const needsPath = info.kind === "local" && new URL(baseUrl).pathname === "/";
        return { ...settings, baseUrl: needsPath ? `${baseUrl}/v1` : baseUrl };
    });

const createSchema = z.object({ name: nameSchema, model: modelSchema, settings: settingsSchema });

const updateSchema = z.strictObject({
    name: nameSchema.optional(),
    model: modelSchema.optional(),
    apiKey: apiKeySchema.optional(),
    isDefault: z.literal(true).optional(),
});

const chatSchema = z.object({
    /** Groups the requests of one conversation in traces. */
    chatId: z.string().max(100).optional(),
    connectionId: z.uuid(),
    messages: chatMessagesSchema,
    /** The tool server to use, if any. */
    toolServer: z.string().optional(),
    /** The reply will be read aloud. */
    voice: z.boolean().optional(),
});

const getId = (req: Request) => parseInput(z.object({ id: z.uuid() }), req.params).id;

async function findModels(req: Request, settings: ProviderSettings): Promise<string[]> {
    try {
        return await listModels(settings);
    } catch (error) {
        req.log.warn({ provider: settings.provider, ...toLogFields(error) }, "Listing models failed");
        throw new HttpError(422, describeProviderError(error, settings));
    }
}

llmRouter.get("/providers", (_req, res) => {
    res.json({ providers: listProviders() });
});

/** Lists the tool servers this user may use. */
llmRouter.get("/tool-servers", (req, res) => {
    res.json({ toolServers: listToolServers(getAuth(req).user) });
});

/** Lists models for settings that aren't saved yet. */
llmRouter.post("/models", async (req, res) => {
    res.json({ models: await findModels(req, parseInput(settingsSchema, req.body)) });
});

llmRouter.get("/connections", async (req, res) => {
    const { id } = getAuth(req).user;
    await ensureDockerConnection(id);
    const rows = await listConnections(id);
    res.json({ connections: rows.map(toPublicConnection) });
});

llmRouter.post("/connections", async (req, res) => {
    const { settings, ...input } = parseInput(createSchema, req.body);
    const row = await createConnection(getAuth(req).user.id, { ...input, ...settings });
    res.status(201).json({ connection: toPublicConnection(row) });
});

llmRouter.patch("/connections/:id", async (req, res) => {
    const input = parseInput(updateSchema, req.body);
    const row = await updateConnection(getAuth(req).user.id, getId(req), input);
    res.json({ connection: toPublicConnection(row) });
});

llmRouter.delete("/connections/:id", async (req, res) => {
    await deleteConnection(getAuth(req).user.id, getId(req));
    res.status(204).end();
});

llmRouter.get("/connections/:id/models", async (req, res) => {
    const row = await getConnection(getAuth(req).user.id, getId(req));
    res.json({ models: await findModels(req, toSettings(row)) });
});

llmRouter.post("/chat", async (req, res) => {
    const { connectionId, ...options } = parseInput(chatSchema, req.body);
    const row = await getConnection(getAuth(req).user.id, connectionId);
    await streamChat(req, res, { connectionId, settings: toSettings(row), model: row.model, ...options });
});
