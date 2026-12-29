import { parseArgs } from "node:util";
import { streamText } from "ai";
import { Client } from "langsmith";
import { evaluate, type EvaluationResult } from "langsmith/evaluation";
import { env } from "../lib/env.js";
import { getTelemetryIntegrations, startLangSmith } from "../lib/telemetry.js";
import { getToolSettings } from "../llm/chat.js";
import { createModel, getProvider, providerIds, type ProviderSettings } from "../llm/providers.js";
import { startToolServer } from "../llm/tools.js";
import { cases, fakeResults, type Expected } from "./blender-cases.js";
import { datasetName, syncDataset, toExamples } from "./dataset.js";
import { score, type Reply } from "./score.js";

const usage = `Usage: pnpm --filter api eval [options] <model> [<model> ...]

  --provider <id>     ${providerIds.join(", ")} (default: ollama)
  --base-url <url>    for local and custom providers
  --repeat <n>        run every case n times (default: 1)
  --local             don't send anything to LangSmith

Cloud providers read their API key from EVAL_API_KEY.`;

/** LangSmith adds the last commit's author to experiments, when they start and when they end. Leave out who that is. */
function withoutAuthor<T extends { metadata?: Record<string, unknown> | null }>(params: T): T {
    const git = params.metadata?.git as Record<string, unknown> | undefined;
    if (!git) return params;
    const { authorName: _name, authorEmail: _email, ...rest } = git;
    return { ...params, metadata: { ...params.metadata, git: rest } };
}

class EvalClient extends Client {
    override createProject(params: Parameters<Client["createProject"]>[0]) {
        return super.createProject(withoutAuthor(params));
    }
    override updateProject(id: string, params: Parameters<Client["updateProject"]>[1]) {
        return super.updateProject(id, withoutAuthor(params));
    }
}

function readOptions() {
    const { values, positionals } = parseArgs({
        // pnpm passes on the "--" that people may put before the options
        args: process.argv.slice(2).filter((arg) => arg !== "--"),
        allowPositionals: true,
        options: {
            provider: { type: "string", default: "ollama" },
            "base-url": { type: "string" },
            repeat: { type: "string", default: "1" },
            local: { type: "boolean", default: false },
        },
    });
    const provider = providerIds.find((id) => id === values.provider);
    const repeat = Number(values.repeat);
    if (!provider || positionals.length === 0 || !Number.isInteger(repeat) || repeat < 1) throw new Error(usage);

    const info = getProvider(provider);
    const apiKey = env.EVAL_API_KEY || null;
    if (info.apiKey === "required" && !apiKey) throw new Error(`Set EVAL_API_KEY to your ${info.name} API key`);
    const settings: ProviderSettings = { provider, apiKey, baseUrl: values["base-url"] ?? info.defaultBaseUrl };
    const upload = !values.local && Boolean(env.LANGSMITH_API_KEY);
    return { models: positionals, settings, repeat, upload, isLocalModel: info.kind === "local" };
}

const { models, settings, repeat, upload, isLocalModel } = readOptions();
const client = new EvalClient({ omitTracedRuntimeInfo: true });
if (upload) {
    startLangSmith(client);
    await syncDataset(client, cases);
} else {
    console.log("Running locally. Nothing is sent to LangSmith.");
    // The SDK prints this for every case when nothing is uploaded. It has no effect.
    const { warn } = console;
    console.warn = (...args) => {
        if (!String(args[0]).startsWith("Can not call 'on_end'")) warn(...args);
    };
}

const toolServer = await startToolServer("blender");
const toolSettings = getToolSettings({ ...toolServer, tools: fakeResults(toolServer.tools) }, settings);

try {
    for (const model of models) {
        const results = await evaluate(
            async function askModel({ prompt }: { prompt: string }): Promise<Reply> {
                // Streams, like the chat
                let failure: unknown;
                const result = streamText({
                    model: createModel(settings, model),
                    prompt,
                    ...toolSettings,
                    abortSignal: AbortSignal.timeout(180_000),
                    telemetry: {
                        functionId: "chat",
                        integrations: getTelemetryIntegrations({ ls_provider: settings.provider }),
                    },
                    onError: ({ error }) => {
                        failure = error;
                    },
                });
                await result.consumeStream();
                if (failure) throw failure;
                const steps = await result.steps;
                return {
                    answer: steps.map((step) => step.text).filter(Boolean).join("\n\n"),
                    toolCalls: steps.flatMap((step) =>
                        step.toolCalls.map(({ toolName, input }) => ({ name: toolName, input })),
                    ),
                };
            },
            {
                client,
                data: upload ? datasetName : toExamples(cases),
                uploadRuns: upload,
                evaluators: [
                    (args: { outputs: Record<string, unknown>; referenceOutputs?: Record<string, unknown> }): EvaluationResult[] =>
                        // A failed request has no outputs
                        args.outputs?.toolCalls
                            ? score(args.outputs as Reply, (args.referenceOutputs ?? {}) as Expected)
                            : [{ key: "passed", score: false, comment: "The request failed" }],
                ],
                experimentPrefix: model.replaceAll(/[^\w.-]+/g, "-"),
                metadata: { models: [`${settings.provider}:${model}`], tools: Object.keys(toolSettings.tools) },
                numRepetitions: repeat,
                // Local models answer one request at a time anyway
                maxConcurrency: isLocalModel ? 1 : 4,
            },
        );

        console.log(`\n${model}`);
        let passed = 0;
        for (const { run, example, evaluationResults } of results.results) {
            const failed = evaluationResults.results.filter(({ key, score }) => key !== "passed" && !score);
            const ok = evaluationResults.results.some(({ key, score }) => key === "passed" && score);
            if (ok) passed += 1;
            const seconds = run.end_time && run.start_time ? (Number(new Date(run.end_time)) - Number(new Date(run.start_time))) / 1000 : 0;
            const why = run.error ? run.error.split("\n")[0] : failed.map(({ key, comment }) => `${key}: ${comment}`).join("; ");
            const name = String(example.metadata?.case ?? example.inputs.prompt);
            console.log(`  ${ok ? "pass" : "FAIL"}  ${name.slice(0, 40).padEnd(16)} ${seconds.toFixed(1).padStart(5)}s  ${why}`);
        }
        console.log(`  ${passed} of ${results.results.length} passed`);
    }
} finally {
    await toolServer.close();
    await client.awaitPendingTraceBatches();
}
process.exit(0);
