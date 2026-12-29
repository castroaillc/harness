import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { Request, Response } from "express";
import {
    convertToModelMessages,
    generateText,
    isStepCount,
    pipeUIMessageStreamToResponse,
    streamText,
    toUIMessageStream,
    type FinishReason,
    type UIMessage,
} from "ai";
import { z } from "zod";
import { env } from "../lib/env.js";
import { getTelemetryIntegrations } from "../lib/telemetry.js";
import { getAuth } from "../middleware/auth.js";
import { describeProviderError, toLogFields } from "./errors.js";
import { createModel, getProvider, type ProviderSettings } from "./providers.js";
import { getApprovalSecret, openToolServer, toolApproval, type ToolServer } from "./tools.js";

/** Sent with each reply, so later requests know which model wrote it. */
export type ChatMetadata = {
    connectionId?: string | undefined;
    model?: string | undefined;
    finishReason?: FinishReason | undefined;
};

const providerMetadataSchema = z.record(z.string(), z.record(z.string(), z.json())).optional();

const partSchema = z.union([
    z.object({ type: z.literal("text"), text: z.string() }),
    z.object({
        type: z.literal("reasoning"),
        text: z.string(),
        providerMetadata: providerMetadataSchema,
    }),
    z.object({ type: z.literal("step-start") }),
    z.object({
        type: z.literal("dynamic-tool"),
        toolName: z.string(),
        toolCallId: z.string(),
        state: z.enum(["approval-requested", "approval-responded", "output-available", "output-error", "output-denied"]),
        input: z.json().optional(),
        output: z.json().optional(),
        errorText: z.string().optional(),
        callProviderMetadata: providerMetadataSchema,
        approval: z
            .object({
                id: z.string(),
                approved: z.boolean().optional(),
                reason: z.string().optional(),
                signature: z.string().optional(),
                inputSchemaInput: z.json().optional(),
            })
            .optional(),
    }),
    // Dropped below. Files matter most: the SDK would download any URL they contain.
    z.object({ type: z.string() }).transform(() => null),
]);

export const chatMessagesSchema = z
    .array(
        z.object({
            id: z.string(),
            role: z.enum(["user", "assistant"]),
            metadata: z.object({ connectionId: z.string().optional(), model: z.string().optional() }).optional(),
            parts: z.array(partSchema),
        }),
    )
    .min(1);

type ChatMessages = z.output<typeof chatMessagesSchema>;

type ChatOptions = {
    /** The same for every request in a conversation. */
    chatId?: string | undefined;
    connectionId: string;
    settings: ProviderSettings;
    model: string;
    messages: ChatMessages;
    toolServer?: string | undefined;
    /** The reply will be read aloud. */
    voice?: boolean | undefined;
};

const withoutThinking = { providerOptions: { ollama: { reasoningEffort: "none" } } };

const voiceInstructions = `You are on a voice call. What you write is read aloud, and what the user says is transcribed, so it can contain mistakes.
Talk like a person on the phone: usually one to three short sentences, then let the user speak. No lists, headings, tables, emoji or links.
Give code or long details only when asked. They appear on the user's screen and aren't read aloud.
If something you heard makes no sense, ask.`;

/** How models use tools. The evals use this too, so they test what the chat does. */
export function getToolSettings(toolServer: Pick<ToolServer, "tools" | "instructions">, { provider }: ProviderSettings) {
    return {
        tools: toolServer.tools,
        toolApproval,
        ...(toolServer.instructions && { instructions: toolServer.instructions }),
        // Stops a confused model from calling tools forever
        stopWhen: isStepCount(15),
        // Small local models can think for minutes before each call, and did no better for it in tests
        ...(provider === "ollama" && withoutThinking),
    };
}

/** Makes a local model load now, so the first reply on a call doesn't wait for it. */
export async function warmUp(settings: ProviderSettings, model: string): Promise<void> {
    if (getProvider(settings.provider).kind !== "local") return;
    await generateText({ model: createModel(settings, model), prompt: "Hi", maxOutputTokens: 1, maxRetries: 0, telemetry: { isEnabled: false } });
}

/** Streams a reply, inside a trace span that the AI SDK's own spans are nested under. */
export function streamChat(req: Request, res: Response, options: ChatOptions): Promise<void> {
    const attributes = {
        "user.id": getAuth(req).user.id,
        "harness.request_id": String(req.id),
        "harness.provider": options.settings.provider,
        "harness.model": options.model,
    };
    return trace.getTracer("harness").startActiveSpan("chat request", { attributes }, async (span) => {
        try {
            const toolServer = options.toolServer ? await openToolServer(req, options.toolServer) : undefined;
            try {
                await streamReply(req, res, options, toolServer);
            } finally {
                await toolServer?.close();
            }
        } catch (error) {
            span.setStatus({ code: SpanStatusCode.ERROR });
            throw error;
        } finally {
            span.end();
        }
    });
}

async function streamReply(
    req: Request,
    res: Response,
    options: ChatOptions,
    toolServer: ToolServer | undefined,
): Promise<void> {
    const { connectionId, settings, model, messages, voice } = options;

    // Reasoning is only valid for the model and account that wrote it, so drop it after a switch
    const sameModel = messages.every(
        ({ role, metadata }) =>
            role === "user" || (metadata?.connectionId === connectionId && metadata.model === model),
    );
    const history = messages
        .map(({ id, role, parts }) => ({
            id,
            role,
            parts: parts.filter((part) => {
                if (part === null) return false;
                if (part.type === "reasoning") return sameModel;
                // Some providers reject tool calls in the history when no tools are sent
                if (part.type === "dynamic-tool") return toolServer !== undefined;
                return true;
            }),
        }))
        .filter((message) => message.parts.some((part) => part?.type !== "step-start")) as UIMessage[];

    // Stop generating when the user presses stop or leaves
    const abort = new AbortController();
    res.on("close", () => abort.abort());

    const span = trace.getActiveSpan();
    // With tracing off, the ID is all zeros
    const traceId = span?.isRecording() ? span.spanContext().traceId : undefined;
    const log = req.log.child({ provider: settings.provider, model, traceId });
    const startedAt = performance.now();
    const finish = (outcome: "completed" | "stopped" | "failed") => {
        span?.setAttribute("harness.outcome", outcome);
        return { outcome, durationMs: Math.round(performance.now() - startedAt) };
    };

    const result = streamText({
        model: createModel(settings, model),
        messages: await convertToModelMessages(history, { tools: toolServer?.tools ?? {} }),
        ...(toolServer && {
            ...getToolSettings(toolServer, settings),
            experimental_toolApprovalSecret: getApprovalSecret(getAuth(req).user.id),
        }),
        ...(voice && {
            instructions: [toolServer?.instructions, voiceInstructions].filter(Boolean).join("\n\n"),
            // On a call, thinking is a long silence
            ...(settings.provider === "ollama" && withoutThinking),
        }),
        abortSignal: abort.signal,
        telemetry: {
            functionId: "chat",
            recordInputs: env.LLM_TRACE_CONTENT,
            recordOutputs: env.LLM_TRACE_CONTENT,
            integrations: getTelemetryIntegrations({
                user_id: getAuth(req).user.id,
                thread_id: options.chatId,
                request_id: String(req.id),
                ls_provider: settings.provider,
            }),
        },
        onEnd: ({ usage, finishReason }) => {
            if (finishReason === "error") return; // onError handles it
            const { inputTokens, outputTokens } = usage;
            log.info({ ...finish("completed"), finishReason, inputTokens, outputTokens }, "LLM reply completed");
        },
        onAbort: () => {
            log.info(finish("stopped"), "LLM reply stopped by the user");
        },
        onError: ({ error }) => {
            span?.setStatus({ code: SpanStatusCode.ERROR, message: describeProviderError(error, settings) });
            log.warn({ ...finish("failed"), ...toLogFields(error) }, "LLM request failed");
        },
    });

    await pipeUIMessageStreamToResponse({
        response: res,
        // Without no-transform, the Next.js proxy compresses the stream and holds it back until the end
        headers: { "Cache-Control": "no-cache, no-transform" },
        // Local models can take a while to load, and proxies drop quiet connections
        keepAliveMs: 10_000,
        stream: toUIMessageStream({
            stream: result.stream,
            messageMetadata: ({ part }): ChatMetadata | undefined => {
                if (part.type === "start") return { connectionId, model };
                if (part.type === "finish") return { finishReason: part.finishReason };
                return undefined;
            },
            onError: (error) => describeProviderError(error, settings),
        }),
    });
}
