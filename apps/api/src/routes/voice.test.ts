import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { app } from "../app.js";
import { env } from "../lib/env.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { signUp } from "../test/helpers.js";

const received: { url: string; type: string | undefined; body: Buffer }[] = [];
let status = 200;
let speechHeaders: Record<string, string> = {};
const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    received.push({ url: req.url!, type: req.headers["content-type"], body: Buffer.concat(chunks) });
    res.writeHead(status, { "Content-Type": req.url === "/speak" ? "audio/pcm" : "application/json", ...speechHeaders });
    res.end(status !== 200 ? "secret details" : req.url === "/speak" ? "RIFF" : JSON.stringify({ text: "Hello" }));
});

let voiceUrl: string;
let provider: Awaited<ReturnType<typeof startFakeProvider>>;
beforeAll(async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    voiceUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    provider = await startFakeProvider();
});
afterAll(() => {
    server.close();
    provider.close();
});
beforeEach(() => {
    received.length = 0;
    status = 200;
    speechHeaders = { "X-Sample-Rate": "24000" };
    env.VOICE_URL = voiceUrl;
});

it("needs a signed-in user", async () => {
    await request(app).get("/api/voice/voices").expect(401);
    await request(app).post("/api/voice/speak").send({ text: "Hi", voice: "v" }).expect(401);
    expect(received).toEqual([]);
});

it("passes audio on unchanged and returns the text", async () => {
    const { agent } = await signUp();
    const audio = Buffer.from([82, 73, 70, 70, 0, 255]);
    const res = await agent.post("/api/voice/transcribe").type("audio/wav").send(audio).expect(200);
    expect(res.body).toEqual({ text: "Hello" });
    expect(received).toEqual([{ url: "/transcribe", type: "audio/wav", body: audio }]);
    await agent.post("/api/voice/transcribe").send({ not: "audio" }).expect(415);
});

it("returns speech", async () => {
    const { agent } = await signUp();
    const res = await agent.post("/api/voice/speak").send({ text: "Hi", voice: "af_heart" }).expect(200);
    expect(res.type).toBe("audio/pcm");
    expect(res.headers["x-sample-rate"]).toBe("24000");
    expect(res.body.toString()).toBe("RIFF");
    expect(JSON.parse(received[0]!.body.toString())).toEqual({ text: "Hi", voice: "af_heart" });
    await agent.post("/api/voice/speak").send({ text: "", voice: "af_heart" }).expect(400);
    // From before it sent samples
    speechHeaders = {};
    const old = await agent.post("/api/voice/speak").send({ text: "Hi", voice: "" }).expect(422);
    expect(old.body.error.message).toContain("Rebuild");
});

it("explains when the voice server is off, and hides its internal errors", async () => {
    const { agent } = await signUp();
    status = 500;
    const failed = await agent.get("/api/voice/voices").expect(422);
    expect(failed.text).not.toContain("secret");
    env.VOICE_URL = "http://127.0.0.1:1";
    const off = await agent.get("/api/voice/voices").expect(422);
    expect(off.body.error.message).toContain("docker compose up -d voice");
});

it("loads local models ahead of time, but only the user's own", async () => {
    const { agent } = await signUp();
    const settings = { provider: "ollama", baseUrl: provider.baseUrl };
    const { body } = await agent.post("/api/llm/connections").send({ name: "T", model: "m", settings }).expect(201);
    const connectionId = body.connection.id;
    await agent.post("/api/voice/warm-up").send({ connectionId }).expect(204);
    expect(provider.chats).toHaveLength(1);

    const other = await signUp();
    await other.agent.post("/api/voice/warm-up").send({ connectionId }).expect(404);
    expect(provider.chats).toHaveLength(1);
});

it("tells the model when its reply is read aloud", async () => {
    const { agent } = await signUp();
    const settings = { provider: "ollama", baseUrl: provider.baseUrl };
    const { body } = await agent.post("/api/llm/connections").send({ name: "T", model: "m", settings }).expect(201);
    const messages = [{ id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] }];
    for (const voice of [true, false]) {
        await agent.post("/api/llm/chat").send({ connectionId: body.connection.id, messages, voice }).expect(200);
        const sent = provider.chats.at(-1)!.body;
        expect(JSON.stringify(sent.messages).includes("voice call")).toBe(voice);
        expect(sent.reasoning_effort).toBe(voice ? "none" : undefined);
    }
});
