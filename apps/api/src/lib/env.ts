import { z } from "zod";

const envSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    DATABASE_URL: z.url(),
    BETTER_AUTH_SECRET: z.string().min(1),
    BETTER_AUTH_URL: z.url(),
    ENCRYPTION_KEY: z
        .string()
        .refine((value) => Buffer.from(value, "base64").length === 32, "must be 32 bytes, base64-encoded"),
    ALLOW_CUSTOM_LLM_URLS: z.stringbool().optional(),
    /** In a container, "localhost" is the container. This is the name of the machine it runs on. */
    HOST_MACHINE: z.string().optional(),
    /** The model that docker-compose.yml runs. Compose sets both. */
    DOCKER_MODEL: z.string().optional(),
    DOCKER_MODEL_URL: z
        .url()
        .default("http://localhost:12434/engines/v1")
        .transform((url) => url.replace(/\/+$/, "")),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
    LLM_TRACE_CONTENT: z.stringbool().optional(),
    // The LangSmith SDK also reads these and its other variables, such as LANGSMITH_ENDPOINT, by itself
    LANGSMITH_TRACING: z.stringbool().default(false),
    LANGSMITH_API_KEY: z.string().optional(),
    LANGSMITH_AGENT_ID: z.string().optional(),
    LANGSMITH_AGENT_ENVIRONMENT: z.enum(["local", "development", "staging", "production"]).optional(),
    LANGSMITH_PROJECT: z.string().optional(),
    EVAL_API_KEY: z.string().optional(),
    VOICE_URL: z.url().default("http://127.0.0.1:8880"),
    TOOLS_ALLOWED_EMAILS: z
        .string()
        .default("")
        .transform((value) => value.split(",").map((email) => email.trim().toLowerCase()).filter(Boolean)),
}).superRefine((value, ctx) => {
    if (!value.LANGSMITH_TRACING) return;
    const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (!value.LANGSMITH_API_KEY) fail("LANGSMITH_API_KEY", "is needed when LANGSMITH_TRACING is on");
    // The SDK only logs a warning and drops every trace unless there is exactly one destination
    const agent = [value.LANGSMITH_AGENT_ID, value.LANGSMITH_AGENT_ENVIRONMENT].filter(Boolean).length;
    if (agent === 1 || (agent === 2) === Boolean(value.LANGSMITH_PROJECT)) {
        fail("LANGSMITH_AGENT_ID", "set this and LANGSMITH_AGENT_ENVIRONMENT, or only LANGSMITH_PROJECT");
    }
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
}

export const env = {
    ...result.data,
    ALLOW_CUSTOM_LLM_URLS: result.data.ALLOW_CUSTOM_LLM_URLS ?? result.data.NODE_ENV !== "production",
    LLM_TRACE_CONTENT: result.data.LLM_TRACE_CONTENT ?? result.data.NODE_ENV === "development",
};
