import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "langsmith";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { env } from "../lib/env.js";
import { startLangSmith } from "../lib/telemetry.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { abandonChat, signUp } from "../test/helpers.js";
import { mcpServers } from "./tools.js";

type Run = {
    id: string;
    name: string;
    run_type: string;
    parent_run_id?: string;
    error?: string;
    end_time?: number;
    inputs?: object;
    outputs?: object;
    extra: { metadata: Record<string, unknown> };
};

/** Requests the client would send to LangSmith. */
let requests: { method: string; url: string; body: string }[] = [];

/** The runs as LangSmith would store them: created by POST, completed by PATCH. */
function getRuns(): Run[] {
    const runs = new Map<string, Run>();
    for (const { method, url, body } of requests) {
        if (!url.includes("/runs")) continue;
        const data = JSON.parse(body) as Run;
        const id = method === "POST" ? data.id : url.split("/").at(-1)!;
        const old = runs.get(id);
        runs.set(id, { ...old, ...data, id, extra: { ...old?.extra, ...data.extra } });
    }
    return [...runs.values()];
}

let provider: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
    provider = await startFakeProvider();
    startLangSmith(
        new Client({
            apiKey: "langsmith-key",
            apiUrl: "https://langsmith.test",
            autoBatchTracing: false,
            omitTracedRuntimeInfo: true,
            fetchImplementation: async (input, init) => {
                requests.push({ method: init?.method ?? "GET", url: String(input), body: await new Response(init?.body).text() });
                return Response.json({});
            },
        }),
    );
});
afterAll(() => provider.close());
beforeEach(() => {
    requests = [];
    env.LLM_TRACE_CONTENT = true;
});

async function connect(model: string, apiKey = "good-key") {
    const { agent, credentials } = await signUp();
    const settings = { provider: "openai-compatible", baseUrl: provider.baseUrl, apiKey };
    const res = await agent.post("/api/llm/connections").send({ name: "Test", model, settings }).expect(201);
    const body = {
        chatId: "conversation-1",
        connectionId: res.body.connection.id,
        messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "my-secret-prompt" }] }],
    };
    return { agent, credentials, body };
}

async function finishedRuns() {
    await vi.waitFor(() => {
        const runs = getRuns();
        expect(runs.length).toBeGreaterThan(1);
        expect(runs.every((run) => run.end_time)).toBe(true);
    });
    const runs = getRuns();
    return { runs, root: runs.find((run) => !run.parent_run_id)!, call: runs.find((run) => run.run_type === "llm")! };
}

it("sends a chat with its conversation, user, model and tokens", async () => {
    const { agent, credentials, body } = await connect("model-a");
    await agent.post("/api/llm/chat").send(body).expect(200);
    const me = await agent.get("/api/me").expect(200);

    const { runs, root, call } = await finishedRuns();
    expect(root).toMatchObject({ name: "chat", run_type: "chain" });
    // LangSmith needs the conversation on every run to group and count correctly
    for (const run of runs) {
        expect(run.extra.metadata).toMatchObject({ thread_id: "conversation-1", user_id: me.body.user.id });
    }
    expect(call.extra.metadata).toMatchObject({
        ls_model_name: "model-a",
        usage_metadata: { input_tokens: 7, output_tokens: 2 },
    });
    expect(JSON.stringify(call.inputs)).toContain("my-secret-prompt");
    expect(JSON.stringify(root.outputs)).toContain("Hello there");

    const sent = JSON.stringify(requests);
    expect(sent).not.toContain("good-key");
    expect(sent).not.toContain(credentials.email);
});

it("leaves out the conversation when content is turned off", async () => {
    env.LLM_TRACE_CONTENT = false;
    const { agent, body } = await connect("model-a");
    await agent.post("/api/llm/chat").send(body).expect(200);

    const { call } = await finishedRuns();
    expect(call.extra.metadata).toMatchObject({ usage_metadata: { input_tokens: 7 } });
    expect(JSON.stringify(requests)).not.toMatch(/my-secret-prompt|Hello/);
});

it("never sends what the user's camera saw", async () => {
    const { agent, body } = await connect("model-a");
    const picture = { type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,cGljdHVyZQ==" };
    const [message] = body.messages;
    const messages = [{ ...message, parts: [picture, ...message!.parts] }];
    await agent.post("/api/llm/chat").send({ ...body, messages }).expect(200);
    await finishedRuns();
    expect(JSON.stringify(provider.chats.at(-1)!.body)).toContain("cGljdHVyZQ==");
    expect(JSON.stringify(requests)).not.toMatch(/cGljdHVyZQ|my-secret-prompt/);
});

it("sends tool calls, with their input and result only when content is on", async () => {
    mcpServers.fake = {
        name: "Fake",
        command: process.execPath,
        args: [fileURLToPath(new URL("../test/fake-tool-server.ts", import.meta.url)), join(tmpdir(), "unused")],
        env: {},
        tools: { read: {} },
    };
    const { agent, credentials, body } = await connect("model-a");
    env.TOOLS_ALLOWED_EMAILS = [credentials.email];
    const messages = [{ id: "1", role: "user", parts: [{ type: "text", text: "call read" }] }];
    for (const content of [true, false]) {
        requests = [];
        env.LLM_TRACE_CONTENT = content;
        await agent.post("/api/llm/chat").send({ ...body, messages, toolServer: "fake" }).expect(200);
        const { runs } = await finishedRuns();
        expect(runs.find((run) => run.run_type === "tool")).toMatchObject({ name: "read" });
        expect(JSON.stringify(requests).includes("from the model")).toBe(content);
    }
});

it("records a failed chat as an error, without the rejected key", async () => {
    const { agent, body } = await connect("model-a", "bad-key");
    await agent.post("/api/llm/chat").send(body).expect(200);

    const { root } = await finishedRuns();
    expect(root.error).toBeTruthy();
    expect(JSON.stringify(requests)).not.toContain("bad-key");
});

it("records a stopped chat as stopped, not as an error", async () => {
    const { credentials, body } = await connect("never-finishes");
    await abandonChat(credentials, body);

    const { root } = await finishedRuns();
    expect(root.error).toBeUndefined();
    expect(root.outputs).toMatchObject({ finish_reason: "stopped" });
});

it.each([
    ["fails", async () => Response.json({}, { status: 500 })],
    ["never answers", () => new Promise<Response>(() => {})],
])("answers without delay when LangSmith %s", async (_, fetchImplementation) => {
    // Batches in the background, as in production
    startLangSmith(new Client({ apiKey: "langsmith-key", apiUrl: "https://langsmith.test", fetchImplementation }));
    const { agent, body } = await connect("model-a");
    const start = performance.now();
    const res = await agent.post("/api/llm/chat").send(body).expect(200);
    expect(res.text).toContain(" there");
    expect(performance.now() - start).toBeLessThan(1_000);
});
