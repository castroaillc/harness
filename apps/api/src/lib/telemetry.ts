import { OpenTelemetry } from "@ai-sdk/otel";
import { metrics } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { envDetector, serviceInstanceIdDetector } from "@opentelemetry/resources";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK, type NodeSDKConfiguration } from "@opentelemetry/sdk-node";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace";
import type { Telemetry } from "ai";
import { Client } from "langsmith";
import { LangSmithTelemetry } from "langsmith/experimental/vercel";
import { env } from "./env.js";
import { logger } from "./logger.js";

let openTelemetry: Telemetry[] = [];
let langSmith: Client | undefined;

const seconds = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40, 80, 160];

/** Metrics the AI SDK leaves out. It records call duration and errors itself. */
const extraMetrics: Telemetry = {
    onLanguageModelCallEnd: ({ provider, modelId, usage, performance }) => {
        const meter = metrics.getMeter("harness");
        const attributes = { "gen_ai.provider.name": provider, "gen_ai.request.model": modelId };

        const tokens = meter.createCounter("harness.llm.tokens", { description: "Tokens used by LLM calls" });
        tokens.add(usage.inputTokens ?? 0, { ...attributes, "gen_ai.token.type": "input" });
        tokens.add(usage.outputTokens ?? 0, { ...attributes, "gen_ai.token.type": "output" });

        if (performance.timeToFirstOutputMs !== undefined) {
            meter
                .createHistogram("harness.llm.time_to_first_output", {
                    description: "Time until the first output of a streamed LLM call",
                    unit: "s",
                    advice: { explicitBucketBoundaries: seconds },
                })
                .record(performance.timeToFirstOutputMs / 1000, attributes);
        }
    },
};

/** Starts collecting OpenTelemetry traces and metrics. Call once per process. */
export function startTelemetry(
    config: Required<Pick<NodeSDKConfiguration, "spanProcessors" | "metricReaders">>,
): NodeSDK {
    const sdk = new NodeSDK({
        serviceName: "harness-api",
        // The default detectors would add details such as the machine's name and the command line.
        // The instance ID keeps metrics from separate API processes apart.
        resourceDetectors: [envDetector, serviceInstanceIdDetector],
        logRecordProcessors: [],
        ...config,
    });
    sdk.start();
    openTelemetry = [new OpenTelemetry(), extraMetrics];
    return sdk;
}

/** Starts sending traces to LangSmith. The client reads the LANGSMITH_* variables. */
export function startLangSmith(client: Client): void {
    langSmith = client;
}

/** Pass these to every AI SDK call as `telemetry.integrations`. LangSmith groups runs by `thread_id`. */
export function getTelemetryIntegrations(metadata: Record<string, string | undefined> = {}): Telemetry[] {
    if (!langSmith) return openTelemetry;
    const integration: Telemetry = LangSmithTelemetry({ client: langSmith, metadata, tracingEnabled: true });
    return [
        ...openTelemetry,
        {
            ...integration,
            // By default, LangSmith shows a chat the user stopped as an error
            onAbort: ({ callId }) => integration.onEnd?.({ callId, finishReason: "stopped" } as never),
        },
    ];
}

/**
 * Sends telemetry to OTEL_EXPORTER_OTLP_ENDPOINT, to LangSmith, to both, or nowhere, depending on the environment.
 * The exporters also read the other standard variables, such as OTEL_EXPORTER_OTLP_HEADERS.
 */
export function exportTelemetry(): void {
    const flushes: (() => Promise<void>)[] = [];

    if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
        const sdk = startTelemetry({
            spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
            metricReaders: [
                new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 15_000 }),
            ],
        });
        flushes.push(() => sdk.shutdown());
        logger.info({ endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT, content: env.LLM_TRACE_CONTENT }, "LLM tracing is on");
    }

    if (env.LANGSMITH_TRACING) {
        // Leaves out details about this machine and its environment variables
        const client = new Client({ omitTracedRuntimeInfo: true });
        startLangSmith(client);
        flushes.push(() => client.awaitPendingTraceBatches());
        logger.info({ content: env.LLM_TRACE_CONTENT }, "LangSmith tracing is on");
    }

    if (flushes.length === 0) return;

    // Send what's left before exiting, but don't hang if an endpoint is down
    const flushAndExit = async () => {
        await Promise.race([
            Promise.allSettled(flushes.map((flush) => flush())),
            new Promise((resolve) => setTimeout(resolve, 2_000)),
        ]);
        process.exit(0);
    };
    process.once("SIGTERM", flushAndExit);
    process.once("SIGINT", flushAndExit);
}
