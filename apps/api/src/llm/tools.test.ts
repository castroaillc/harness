import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type DynamicToolUIPart, type UIMessage } from "ai";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { env } from "../lib/env.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { signUp } from "../test/helpers.js";
import { mcpServers } from "./tools.js";

const folder = mkdtempSync(join(tmpdir(), "harness-tools-"));
const notesFile = join(folder, "notes.txt");
const notes = () => (existsSync(notesFile) ? readFileSync(notesFile, "utf8") : "");

let provider: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
    provider = await startFakeProvider();
    mcpServers.fake = {
        name: "Fake",
        command: process.execPath,
        args: [fileURLToPath(new URL("../test/fake-tool-server.ts", import.meta.url)), notesFile],
        env: {},
        tools: { read: { fixedInput: { size: 5 } }, write: {} },
    };
});
afterAll(() => {
    provider.close();
    rmSync(folder, { recursive: true });
});
beforeEach(() => {
    rmSync(notesFile, { force: true });
    env.TOOLS_ALLOWED_EMAILS = [];
});

async function setUp({ allowed = true, providerId = "openai-compatible" } = {}) {
    const { agent, credentials } = await signUp();
    if (allowed) env.TOOLS_ALLOWED_EMAILS.push(credentials.email);
    const settings = { provider: providerId, baseUrl: provider.baseUrl };
    const { body } = await agent.post("/api/llm/connections").send({ name: "Test", model: "m", settings }).expect(201);
    const send = (messages: UIMessage[], toolServer: string | undefined = "fake") =>
        agent.post("/api/llm/chat").send({ connectionId: body.connection.id, messages, toolServer });
    return { agent, send };
}

const ask = (text: string): UIMessage => ({ id: "1", role: "user", parts: [{ type: "text", text }] });

/** Builds the reply the way the browser does. */
async function readReply(text: string, message?: UIMessage): Promise<UIMessage> {
    const chunks = parseJsonEventStream({
        stream: new Response(text).body!,
        schema: uiMessageChunkSchema,
    }).pipeThrough(
        new TransformStream({
            transform(chunk, controller) {
                if (!chunk.success) throw chunk.error;
                controller.enqueue(chunk.value);
            },
        }),
    );
    let reply = message;
    for await (const next of readUIMessageStream({ stream: chunks, ...(message && { message }) })) reply = next;
    return reply!;
}

const toolPart = (message: UIMessage) =>
    message.parts.find((part): part is DynamicToolUIPart => part.type === "dynamic-tool")!;

/** Asks for the "write" tool and returns the reply, with the approval request answered. */
async function answerWriteRequest(send: Awaited<ReturnType<typeof setUp>>["send"], approved: boolean) {
    const reply = await readReply((await send([ask("call write")]).expect(200)).text);
    const part = toolPart(reply);
    expect(part.state).toBe("approval-requested");
    expect(notes()).toBe("");
    Object.assign(part, { state: "approval-responded", approval: { ...part.approval, approved } });
    return { reply, part };
}

it("lists tool servers only for allowed accounts", async () => {
    const { agent } = await setUp();
    const other = await setUp({ allowed: false });
    expect((await agent.get("/api/llm/tool-servers")).body.toolServers).toContainEqual({ id: "fake", name: "Fake" });
    expect((await other.agent.get("/api/llm/tool-servers")).body.toolServers).toEqual([]);
    await other.send([ask("call read")]).expect(403);
});

it("runs read-only tools by itself, with the fixed input", async () => {
    const { send } = await setUp();
    const reply = await readReply((await send([ask("call read")]).expect(200)).text);
    expect(toolPart(reply)).toMatchObject({
        state: "output-available",
        output: { content: [{ text: 'read: {"text":"from the model","size":5}' }] },
    });
    expect(reply.parts.at(-1)).toMatchObject({ type: "text", text: "Hello there" });
});

it("offers the model only the listed tools, and none when they are off", async () => {
    const { send } = await setUp();
    await send([ask("Hi")]).expect(200);
    expect(provider.chats.at(-1)!.body.tools!.map((tool) => tool.function.name).sort()).toEqual(["read", "write"]);
    await send([ask("Hi")], "").expect(200);
    expect(provider.chats.at(-1)!.body.tools).toBeUndefined();
});

it("turns thinking off for Ollama only while tools are on", async () => {
    const { send } = await setUp({ providerId: "ollama" });
    await send([ask("Hi")]).expect(200);
    expect(provider.chats.at(-1)!.body.reasoning_effort).toBe("none");
    await send([ask("Hi")], "").expect(200);
    expect(provider.chats.at(-1)!.body.reasoning_effort).toBeUndefined();
});

it("runs other tools only after approval", async () => {
    const { send } = await setUp();
    const { reply } = await answerWriteRequest(send, true);
    const finished = await readReply((await send([ask("call write"), reply]).expect(200)).text, reply);
    expect(notes()).toBe("from the model\n");
    expect(toolPart(finished).state).toBe("output-available");
    expect(finished.parts.at(-1)).toMatchObject({ type: "text", text: "Hello there" });
});

it("doesn't run a denied tool, and tells the model", async () => {
    const { send } = await setUp();
    const { reply } = await answerWriteRequest(send, false);
    await send([ask("call write"), reply]).expect(200);
    expect(notes()).toBe("");
    expect(provider.chats.at(-1)!.body.messages.at(-1)).toMatchObject({ role: "tool" });
});

it("rejects approvals that were changed or made up", async () => {
    const { send } = await setUp();
    const { reply, part } = await answerWriteRequest(send, true);
    part.input = { text: "something else" };
    await send([ask("call write"), reply]);
    part.input = { text: "from the model", size: 1 };
    delete part.approval!.signature;
    await send([ask("call write"), reply]);
    expect(notes()).toBe("");
});

it("rejects an approval from another account", async () => {
    const { send } = await setUp();
    const { reply } = await answerWriteRequest(send, true);
    const other = await setUp();
    await other.send([ask("call write"), reply]);
    expect(notes()).toBe("");
});

it("explains when a tool server can't start", async () => {
    const { send } = await setUp();
    mcpServers.broken = { name: "Broken", command: "no-such-command", args: [], env: {}, tools: {} };
    const res = await send([ask("Hi")], "broken").expect(422);
    expect(res.body.error.message).toContain("Couldn't start the Broken tools");
    expect(JSON.stringify(res.body)).not.toContain("no-such-command");
});

it("allows every account with *, and only listed ones without it", async () => {
    const { agent } = await setUp({ allowed: false });
    const count = async () => {
        const { body } = await agent.get("/api/llm/tool-servers").expect(200);
        return (Object.values(body)[0] as unknown[]).length;
    };
    expect(await count()).toBe(0);
    env.TOOLS_ALLOWED_EMAILS = ["*"];
    expect(await count()).toBeGreaterThan(0);
});
