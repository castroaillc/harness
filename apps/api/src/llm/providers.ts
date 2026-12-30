import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { z } from "zod";
import { env } from "../lib/env.js";

export const providerIds = ["docker", "ollama", "lmstudio", "anthropic", "openai", "google", "openai-compatible"] as const;
export type ProviderId = (typeof providerIds)[number];

export type ProviderInfo = {
    id: ProviderId;
    name: string;
    kind: "local" | "cloud" | "custom";
    apiKey: "required" | "optional" | "none";
    /** Set for providers whose URL the user can change. */
    defaultBaseUrl: string | null;
};

const providers: Record<ProviderId, Omit<ProviderInfo, "id">> = {
    docker: { name: "Docker", kind: "local", apiKey: "none", defaultBaseUrl: null },
    ollama: { name: "Ollama", kind: "local", apiKey: "none", defaultBaseUrl: "http://localhost:11434/v1" },
    lmstudio: { name: "LM Studio", kind: "local", apiKey: "none", defaultBaseUrl: "http://localhost:1234/v1" },
    anthropic: { name: "Anthropic", kind: "cloud", apiKey: "required", defaultBaseUrl: null },
    openai: { name: "OpenAI", kind: "cloud", apiKey: "required", defaultBaseUrl: null },
    google: { name: "Google Gemini", kind: "cloud", apiKey: "required", defaultBaseUrl: null },
    "openai-compatible": { name: "OpenAI-compatible", kind: "custom", apiKey: "optional", defaultBaseUrl: "" },
};

export function getProvider(id: ProviderId): ProviderInfo {
    return { id, ...providers[id] };
}

/** Local and custom providers are only offered where the server may call user-chosen URLs. */
export function isAvailable(id: ProviderId): boolean {
    // Its address comes from the server, not from users
    if (id === "docker") return env.DOCKER_MODEL !== undefined;
    return providers[id].kind === "cloud" || env.ALLOW_CUSTOM_LLM_URLS;
}

export function listProviders(): ProviderInfo[] {
    return providerIds.filter(isAvailable).map(getProvider);
}

/** What is needed to reach a provider. */
export type ProviderSettings = {
    provider: ProviderId;
    baseUrl: string | null;
    apiKey: string | null;
};

/** Users enter addresses as seen from this machine, but in a container "localhost" is something else. */
export function reachable(url: string): string {
    if (!env.HOST_MACHINE) return url;
    return url.replace(/^(https?:\/\/)(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i, `$1${env.HOST_MACHINE}`);
}

/**
 * A fetch that removes the API key from error responses. Some providers repeat it in the message,
 * which would then show up in traces, logs and the chat.
 */
function createFetch(apiKey: string | null): typeof fetch {
    return async (input, init) => {
        const res = await fetch(input, init);
        if (res.ok || !apiKey) return res;
        const body = (await res.text()).replaceAll(apiKey, "[API key]");
        const headers = new Headers(res.headers);
        // These describe the original body
        headers.delete("content-length");
        headers.delete("content-encoding");
        return new Response(body, { status: res.status, statusText: res.statusText, headers });
    };
}

export function createModel({ provider, baseUrl, apiKey }: ProviderSettings, model: string): LanguageModel {
    const fetch = createFetch(apiKey);
    switch (provider) {
        case "anthropic":
            return createAnthropic({ apiKey: apiKey ?? "", fetch })(model);
        case "openai":
            return createOpenAI({ apiKey: apiKey ?? "", fetch })(model);
        case "google":
            return createGoogle({ apiKey: apiKey ?? "", fetch })(model);
        case "docker":
        case "ollama":
        case "lmstudio":
        case "openai-compatible":
            return createOpenAICompatible({
                name: provider,
                fetch,
                baseURL: reachable(baseUrl ?? ""),
                // Without this, streamed replies don't report token counts
                includeUsage: true,
                // Otherwise screenshots from tools are sent as long runs of base64 text
                supportsMultiPartToolContent: true,
                ...(apiKey && { apiKey }),
            })(model);
    }
}

const openAiModels = z.object({ data: z.array(z.object({ id: z.string() })).nullable() });
const googleModels = z.object({
    models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).optional() })),
});

// OpenAI lists every model it has, including ones that can't chat
const notChatModels = /embedding|whisper|tts|dall-e|image|moderation|audio|realtime|transcribe|sora|babbage|davinci/;

/** Thrown when a provider answers a model list request with an error status. */
export class ProviderResponseError extends Error {
    constructor(readonly statusCode: number) {
        super(`Provider responded with status ${statusCode}`);
        this.name = "ProviderResponseError";
    }
}

/** Asks the provider which models are available. This also checks the URL and API key. */
export async function listModels({ provider, baseUrl, apiKey }: ProviderSettings): Promise<string[]> {
    const get = async (url: string, headers: Record<string, string>): Promise<unknown> => {
        const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new ProviderResponseError(res.status);
        return res.json();
    };
    const ids = (body: unknown) => (openAiModels.parse(body).data ?? []).map((model) => model.id);

    switch (provider) {
        case "anthropic":
            return ids(
                await get("https://api.anthropic.com/v1/models?limit=1000", {
                    "x-api-key": apiKey ?? "",
                    "anthropic-version": "2023-06-01",
                }),
            );
        case "openai":
            return ids(await get("https://api.openai.com/v1/models", { Authorization: `Bearer ${apiKey}` }))
                .filter((id) => !notChatModels.test(id))
                .sort();
        case "google": {
            const body = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
                "x-goog-api-key": apiKey ?? "",
            });
            return googleModels
                .parse(body)
                .models.filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
                .map((model) => model.name.replace(/^models\//, ""));
        }
        case "docker":
        case "ollama":
        case "lmstudio":
        case "openai-compatible": {
            const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
            return ids(await get(`${reachable(baseUrl ?? "")}/models`, headers)).sort();
        }
    }
}
