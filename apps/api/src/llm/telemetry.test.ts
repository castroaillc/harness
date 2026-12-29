import { SpanStatusCode } from "@opentelemetry/api";
import {
    AggregationTemporality,
    InMemoryMetricExporter,
    PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { env } from "../lib/env.js";
import { startTelemetry } from "../lib/telemetry.js";
import { startFakeProvider } from "../test/fake-provider.js";
import { abandonChat, signUp } from "../test/helpers.js";

const spanExporter = new InMemorySpanExporter();
const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const metricReader = new PeriodicExportingMetricReader({ exporter: metricExporter, exportIntervalMillis: 3_600_000 });

let provider: Awaited<ReturnType<typeof startFakeProvider>>;
let sdk: ReturnType<typeof startTelemetry>;
beforeAll(async () => {
    sdk = startTelemetry({
        spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
        metricReaders: [metricReader],
    });
    provider = await startFakeProvider();
});
afterAll(async () => {
    provider.close();
    await sdk.shutdown();
});
beforeEach(() => {
    spanExporter.reset();
    env.LLM_TRACE_CONTENT = false;
});

async function connect(model: string, apiKey = "good-key") {
    const { agent, credentials } = await signUp();
    const settings = { provider: "openai-compatible", baseUrl: provider.baseUrl, apiKey };
    const res = await agent.post("/api/llm/connections").send({ name: "Test", model, settings }).expect(201);
    const body = {
        connectionId: res.body.connection.id,
        messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "my-secret-prompt" }] }],
    };
    return { agent, credentials, body };
}

async function finishedSpans() {
    await vi.waitFor(() => expect(spanExporter.getFinishedSpans().map((s) => s.name)).toContain("chat request"));
    const spans = spanExporter.getFinishedSpans();
    return {
        spans,
        root: spans.find((s) => s.name === "chat request")!,
        call: spans.find((s) => s.name.startsWith("chat model-")),
    };
}

/** Everything a trace backend would receive about the spans. */
const dump = (spans: ReturnType<typeof spanExporter.getFinishedSpans>) =>
    JSON.stringify(spans.map(({ name, attributes, events, status }) => ({ name, attributes, events, status })));

it("traces a chat with its user and token counts, without the conversation or API key", async () => {
    const { agent, body } = await connect("model-traced");
    await agent.post("/api/llm/chat").send(body).expect(200);

    const me = await agent.get("/api/me").expect(200);
    const { spans, root, call } = await finishedSpans();
    expect(root.attributes).toMatchObject({
        "user.id": me.body.user.id,
        "harness.provider": "openai-compatible",
        "harness.outcome": "completed",
    });
    expect(call?.attributes).toMatchObject({ "gen_ai.usage.input_tokens": 7, "gen_ai.usage.output_tokens": 2 });
    // One trace per chat, and none for signing in or checking the session
    expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(1);
    expect(dump(spans)).not.toMatch(/my-secret-prompt|Hello|good-key/);
});

it("includes the conversation when content is turned on, but never the API key", async () => {
    env.LLM_TRACE_CONTENT = true;
    const { agent, body } = await connect("model-content");
    await agent.post("/api/llm/chat").send(body).expect(200);

    const text = dump((await finishedSpans()).spans);
    expect(text).toContain("my-secret-prompt");
    expect(text).toContain("Hello there");
    expect(text).not.toContain("good-key");
});

it("marks failed chats without recording the rejected key", async () => {
    env.LLM_TRACE_CONTENT = true;
    const { agent, body } = await connect("model-failed", "bad-key");
    await agent.post("/api/llm/chat").send(body);

    const { spans, root } = await finishedSpans();
    expect(root.status).toEqual({
        code: SpanStatusCode.ERROR,
        message: "OpenAI-compatible rejected the API key.",
    });
    expect(root.attributes["harness.outcome"]).toBe("failed");
    expect(dump(spans)).not.toContain("bad-key");
});

it("records a stopped chat as stopped, not failed", async () => {
    const { credentials, body } = await connect("never-finishes");
    await abandonChat(credentials, body);

    const { root } = await finishedSpans();
    expect(root.attributes["harness.outcome"]).toBe("stopped");
    expect(root.status.code).toBe(SpanStatusCode.UNSET);
});

it("counts tokens and times calls by model", async () => {
    const { agent, body } = await connect("model-metrics");
    await agent.post("/api/llm/chat").send(body).expect(200);
    await finishedSpans();
    await metricReader.forceFlush();

    const metrics = metricExporter.getMetrics().at(-1)!.scopeMetrics.flatMap((scope) => scope.metrics);
    const points = (name: string) =>
        metrics
            .find((metric) => metric.descriptor.name === name)!
            .dataPoints.filter((point) => point.attributes["gen_ai.request.model"] === "model-metrics");

    const tokens = points("harness.llm.tokens").map((p) => [p.attributes["gen_ai.token.type"], p.value]);
    expect(Object.fromEntries(tokens)).toEqual({ input: 7, output: 2 });
    expect(points("harness.llm.time_to_first_output")).toHaveLength(1);
    expect(points("gen_ai.client.inference.duration")).toHaveLength(1);
});
