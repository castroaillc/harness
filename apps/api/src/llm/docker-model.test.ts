import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { env } from "../lib/env.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { signUp } from "../test/helpers.js";

let provider: Awaited<ReturnType<typeof startFakeProvider>>;
const originalUrl = env.DOCKER_MODEL_URL;
beforeAll(async () => {
    provider = await startFakeProvider();
});
afterAll(() => provider.close());
beforeEach(() => {
    env.DOCKER_MODEL = undefined;
    env.DOCKER_MODEL_URL = originalUrl;
});

type Connection = { id: string; provider: string; model: string; name: string; isDefault: boolean };
type Agent = Awaited<ReturnType<typeof signUp>>["agent"];
const list = async (agent: Agent): Promise<Connection[]> =>
    (await agent.get("/api/llm/connections").expect(200)).body.connections;

it("gives every account the model from Docker Compose once, as the default", async () => {
    const { agent } = await signUp();
    expect(await list(agent)).toEqual([]);

    const settings = { provider: "ollama", baseUrl: provider.baseUrl };
    const { body } = await agent.post("/api/llm/connections").send({ name: "Mine", model: "m", settings }).expect(201);
    env.DOCKER_MODEL = "ai/gemma4:12b";
    await Promise.all([list(agent), list(agent), list(agent)]);
    const connections = await list(agent);
    expect(connections).toHaveLength(2);
    expect(connections[0]).toMatchObject({ provider: "docker", model: "ai/gemma4:12b", name: "gemma4:12b (Docker)", isDefault: true });

    // The user's own choice stays, also when the model changes
    await agent.patch(`/api/llm/connections/${body.connection.id}`).send({ isDefault: true }).expect(200);
    env.DOCKER_MODEL = "ai/other:1b";
    const later = await list(agent);
    expect(later).toHaveLength(2);
    expect(later[0]).toMatchObject({ name: "Mine", isDefault: true });
    expect(later[1]).toMatchObject({ provider: "docker", model: "ai/other:1b", isDefault: false });
});

it("chats with it, without thinking on a call", async () => {
    env.DOCKER_MODEL = "ai/gemma4:12b";
    env.DOCKER_MODEL_URL = provider.baseUrl;
    const { agent } = await signUp();
    const [connection] = await list(agent);
    const messages = [{ id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] }];
    for (const voice of [true, false]) {
        const body = { connectionId: connection!.id, messages, voice };
        expect((await agent.post("/api/llm/chat").send(body).expect(200)).text).toContain("Hello");
        const sent = provider.chats.at(-1)!.body as { chat_template_kwargs?: unknown };
        expect(sent.chat_template_kwargs).toEqual(voice ? { enable_thinking: false } : undefined);
    }
});

it("can't be removed or pointed at another address", async () => {
    env.DOCKER_MODEL = "ai/gemma4:12b";
    env.DOCKER_MODEL_URL = provider.baseUrl;
    const { agent } = await signUp();
    const [connection] = await list(agent);
    const response = await agent.delete(`/api/llm/connections/${connection!.id}`).expect(422);
    expect(response.text).toContain("comes with the app");
    expect(await list(agent)).toHaveLength(1);

    // Nothing listens on port 9, so this only works if the server uses its own address
    const settings = { provider: "docker", baseUrl: "http://127.0.0.1:9/v1" };
    await agent.post("/api/llm/models").send(settings).expect(200);
});
