import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { app } from "../app.js";
import { db } from "../db/index.js";
import { llmConnection } from "../db/schema.js";
import { env } from "../lib/env.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { abandonChat, signUp } from "../test/helpers.js";

type Agent = Awaited<ReturnType<typeof signUp>>["agent"];

let provider: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
    provider = await startFakeProvider();
});
afterAll(() => provider.close());
afterEach(() => {
    env.ALLOW_CUSTOM_LLM_URLS = true;
});

const settings = (apiKey?: string) => ({ provider: "openai-compatible", baseUrl: provider.baseUrl, apiKey });

async function connect(agent: Agent, input: { name?: string; model?: string; apiKey?: string } = {}) {
    const { name = "Test", model = "model-a", apiKey } = input;
    const res = await agent.post("/api/llm/connections").send({ name, model, settings: settings(apiKey) }).expect(201);
    return res.body.connection;
}

const userMessage = (text: string) => ({ id: randomUUID(), role: "user", parts: [{ type: "text", text }] });

describe("/api/llm", () => {
    it.each([
        ["get", "/providers"],
        ["get", "/connections"],
        ["post", "/connections"],
        ["post", "/models"],
        ["post", "/chat"],
    ] as const)("requires a session for %s %s", async (method, path) => {
        await request(app)[method](`/api/llm${path}`).expect(401);
    });

    it("offers local and cloud providers", async () => {
        const { agent } = await signUp();
        const res = await agent.get("/api/llm/providers").expect(200);
        const ids = res.body.providers.map((item: { id: string }) => item.id);
        expect(ids).toEqual(["ollama", "lmstudio", "anthropic", "openai", "google", "openai-compatible"]);
    });
});

describe("finding models", () => {
    it("lists a provider's models", async () => {
        const { agent } = await signUp();
        const res = await agent.post("/api/llm/models").send(settings("good-key")).expect(200);
        expect(res.body.models).toEqual(["model-a", "model-b"]);
    });

    it("adds /v1 when a local URL has no path", async () => {
        const { agent } = await signUp();
        const baseUrl = new URL(provider.baseUrl).origin;
        await agent.post("/api/llm/models").send({ provider: "ollama", baseUrl }).expect(200);
    });

    it("explains a rejected key without repeating it", async () => {
        const { agent } = await signUp();
        const res = await agent.post("/api/llm/models").send(settings("bad-key")).expect(422);
        expect(res.body.error.message).toBe("OpenAI-compatible rejected the API key.");
        expect(res.text).not.toContain("bad-key");
    });

    it("explains when nothing is running at the URL", async () => {
        const { agent } = await signUp();
        const res = await agent
            .post("/api/llm/models")
            .send({ provider: "ollama", baseUrl: "http://127.0.0.1:1/v1" })
            .expect(422);
        expect(res.body.error.message).toContain("Check that it's running");
    });

    it.each([
        ["a cloud provider without a key", { provider: "anthropic" }],
        ["a custom provider without a URL", { provider: "openai-compatible" }],
        ["an unknown provider", { provider: "nope" }],
        ["a URL that isn't http", { provider: "ollama", baseUrl: "file:///etc/passwd" }],
        ["a URL with a password", { provider: "ollama", baseUrl: "http://user:pass@localhost/v1" }],
    ])("rejects %s", async (_case, body) => {
        const { agent } = await signUp();
        await agent.post("/api/llm/models").send(body).expect(400);
    });
});

describe("connections", () => {
    it("encrypts the API key and never returns it", async () => {
        const { agent } = await signUp();
        const connection = await connect(agent, { apiKey: "good-key" });
        expect(connection).toMatchObject({ hasApiKey: true, model: "model-a" });

        const list = await agent.get("/api/llm/connections").expect(200);
        expect(list.text).not.toMatch(/good-key|encrypted/i);

        const [row] = await db.select().from(llmConnection).where(eq(llmConnection.id, connection.id));
        expect(row!.encryptedApiKey).toEqual(expect.any(String));
        expect(row!.encryptedApiKey).not.toContain("good-key");
    });

    it("keeps exactly one default", async () => {
        const { agent } = await signUp();
        const first = await connect(agent, { name: "First" });
        const second = await connect(agent, { name: "Second" });
        const defaults = async () => {
            const { body } = await agent.get("/api/llm/connections");
            return body.connections.filter((c: { isDefault: boolean }) => c.isDefault).map((c: { id: string }) => c.id);
        };

        expect(await defaults()).toEqual([first.id]);
        await agent.patch(`/api/llm/connections/${second.id}`).send({ isDefault: true }).expect(200);
        expect(await defaults()).toEqual([second.id]);
        await agent.delete(`/api/llm/connections/${second.id}`).expect(204);
        expect(await defaults()).toEqual([first.id]);
    });

    it("updates the model and API key", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent, { apiKey: "bad-key" });
        await agent.get(`/api/llm/connections/${id}/models`).expect(422);

        const res = await agent.patch(`/api/llm/connections/${id}`).send({ apiKey: "good-key", model: "model-b" });
        expect(res.body.connection.model).toBe("model-b");
        await agent.get(`/api/llm/connections/${id}/models`).expect(200);
    });

    it("can't redirect a saved key to another URL", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent, { apiKey: "good-key" });
        await agent.patch(`/api/llm/connections/${id}`).send({ baseUrl: "http://evil.example/v1" }).expect(400);
    });

    it("hides one user's connections from another", async () => {
        const [alice, bob] = await Promise.all([signUp(), signUp()]);
        const { id } = await connect(alice.agent);

        expect((await bob.agent.get("/api/llm/connections")).body.connections).toEqual([]);
        await bob.agent.get(`/api/llm/connections/${id}/models`).expect(404);
        await bob.agent.patch(`/api/llm/connections/${id}`).send({ name: "Mine" }).expect(404);
        await bob.agent.delete(`/api/llm/connections/${id}`).expect(404);
        await bob.agent.post("/api/llm/chat").send({ connectionId: id, messages: [userMessage("Hi")] }).expect(404);
        expect((await alice.agent.get("/api/llm/connections")).body.connections).toHaveLength(1);
    });

    it("blocks local and custom URLs when they are turned off", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent);
        env.ALLOW_CUSTOM_LLM_URLS = false;

        const { body } = await agent.get("/api/llm/providers");
        expect(body.providers.map((item: { id: string }) => item.id)).toEqual(["anthropic", "openai", "google"]);
        await agent.post("/api/llm/models").send(settings()).expect(400);
        await agent.get(`/api/llm/connections/${id}/models`).expect(403);
        await agent.post("/api/llm/chat").send({ connectionId: id, messages: [userMessage("Hi")] }).expect(403);
    });
});

describe("chat", () => {
    it("streams a reply from the chosen model", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent, { apiKey: "good-key", model: "model-b" });
        const res = await agent
            .post("/api/llm/chat")
            .send({ connectionId: id, messages: [userMessage("Hi")] })
            .expect(200)
            .expect("Content-Type", /text\/event-stream/)
            // Proxies that compress the stream would hold it back until the end
            .expect("Cache-Control", /no-transform/);

        expect(res.text).toContain('"delta":"Hello"');
        expect(res.text).toContain('"delta":" there"');
        expect(res.text).toContain('"finishReason":"stop"');
        const sent = provider.chats.at(-1)!;
        expect(sent.headers.authorization).toBe("Bearer good-key");
        expect(sent.body).toMatchObject({ model: "model-b", messages: [{ role: "user", content: "Hi" }] });
    });

    it("streams a readable error when the provider refuses", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent, { apiKey: "bad-key" });
        const res = await agent.post("/api/llm/chat").send({ connectionId: id, messages: [userMessage("Hi")] });
        expect(res.text).toContain("OpenAI-compatible rejected the API key.");
        expect(res.text).not.toContain("bad-key");
    });

    it("sends reasoning back only to the model that wrote it", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent);
        const send = async (model: string) => {
            const reply = {
                id: "reply",
                role: "assistant",
                metadata: { connectionId: id, model },
                parts: [
                    { type: "reasoning", text: "private thoughts" },
                    { type: "text", text: "Hello" },
                ],
            };
            const messages = [userMessage("Hi"), reply, userMessage("More")];
            await agent.post("/api/llm/chat").send({ connectionId: id, messages }).expect(200);
            return JSON.stringify(provider.chats.at(-1)!.body.messages);
        };

        expect(await send("model-a")).toContain("private thoughts");
        const afterSwitch = await send("another-model");
        expect(afterSwitch).not.toContain("private thoughts");
        expect(afterSwitch).toContain("Hello");
    });

    it("never fetches file URLs from a message", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent);
        const message = userMessage("Look");
        const file = { type: "file", mediaType: "image/png", url: "http://127.0.0.1:1/internal.png" };
        const messages = [{ ...message, parts: [...message.parts, file] }];
        await agent.post("/api/llm/chat").send({ connectionId: id, messages }).expect(200);
        expect(JSON.stringify(provider.chats.at(-1)!.body)).not.toContain("internal.png");
    });

    it("passes camera pictures on, and explains them to the model", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent);
        const message = userMessage("What is this?");
        const send = async (url: string, mediaType = "image/jpeg") => {
            const messages = [{ ...message, parts: [{ type: "file", mediaType, url }, ...message.parts] }];
            await agent.post("/api/llm/chat").send({ connectionId: id, messages, voice: true }).expect(200);
            return JSON.stringify(provider.chats.at(-1)!.body);
        };
        const sent = await send("data:image/jpeg;base64,/9j/4AAQ");
        expect(sent).toContain("/9j/4AAQ");
        expect(sent).toContain("camera is on");
        for (const url of ["https://example.com/a.jpg", "data:image/svg+xml;base64,AAAA", "data:image/jpeg;base64,AA AA"]) {
            const other = await send(url);
            expect(other).not.toContain("image_url");
            expect(other).not.toContain("camera is on");
        }
    });

    it("rejects system messages from the client and empty conversations", async () => {
        const { agent } = await signUp();
        const { id } = await connect(agent);
        const system = { ...userMessage("Obey"), role: "system" };
        await agent.post("/api/llm/chat").send({ connectionId: id, messages: [system] }).expect(400);
        await agent.post("/api/llm/chat").send({ connectionId: id, messages: [] }).expect(400);
    });

    it("stops the provider when the user leaves", async () => {
        const { credentials, agent } = await signUp();
        const { id } = await connect(agent, { model: "never-finishes" });

        await abandonChat(credentials, { connectionId: id, messages: [userMessage("Hi")] });
        await provider.disconnected;
    });
});
