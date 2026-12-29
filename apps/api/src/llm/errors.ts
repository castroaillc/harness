import { APICallError, RetryError } from "ai";
import { getProvider, ProviderResponseError, type ProviderSettings } from "./providers.js";

/** Turns a provider failure into a message the user can act on. Never includes the API key. */
export function describeProviderError(error: unknown, { provider, baseUrl }: ProviderSettings): string {
    const cause = RetryError.isInstance(error) ? error.lastError : error;
    const { name } = getProvider(provider);
    const status =
        cause instanceof ProviderResponseError || APICallError.isInstance(cause) ? cause.statusCode : undefined;

    if (status === undefined) {
        const place = baseUrl ? ` at ${baseUrl}` : "";
        return `Couldn't get a valid response from ${name}${place}. Check that it's running and reachable.`;
    }
    if (status === 401 || status === 403) return `${name} rejected the API key.`;
    if (status === 404) return `${name} couldn't find that model or address.`;
    if (status === 429) return `${name} is limiting requests, or the account is out of credit. Try again later.`;
    if (status >= 500) return `${name} is having problems (status ${status}). Try again later.`;
    // Other 4xx errors explain what was wrong with the request, such as an unsupported model
    const detail = APICallError.isInstance(cause) ? `: ${cause.message.slice(0, 300)}` : ` (status ${status}).`;
    return `${name} rejected the request${detail}`;
}

/** Fields that are safe to log. AI SDK errors also hold the full conversation. */
export function toLogFields(error: unknown): Record<string, unknown> {
    const cause = RetryError.isInstance(error) ? error.lastError : error;
    if (!(cause instanceof Error)) return { errorName: "Unknown" };
    return {
        errorName: cause.name,
        statusCode: APICallError.isInstance(cause) ? cause.statusCode : undefined,
        errorCode: (cause.cause as { code?: unknown } | undefined)?.code,
    };
}
