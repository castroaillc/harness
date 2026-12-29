import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// env.ts validates on import, so load a fresh copy for each test
const loadEnv = async () => (await import("./env.js")).env;

describe("env", () => {
    beforeEach(() => {
        vi.resetModules();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("applies defaults", async () => {
        vi.stubEnv("PORT", undefined);
        vi.stubEnv("LOG_LEVEL", undefined);
        expect(await loadEnv()).toMatchObject({ PORT: 3000, LOG_LEVEL: "info" });
    });

    it.each([
        ["development", undefined, true],
        ["production", undefined, false],
        ["production", "true", true],
        ["development", "false", false],
    ])("in %s with ALLOW_CUSTOM_LLM_URLS=%s, custom URLs are %s", async (nodeEnv, value, expected) => {
        vi.stubEnv("NODE_ENV", nodeEnv);
        vi.stubEnv("ALLOW_CUSTOM_LLM_URLS", value);
        expect((await loadEnv()).ALLOW_CUSTOM_LLM_URLS).toBe(expected);
    });

    it.each([
        ["development", undefined, true],
        ["production", undefined, false],
        ["production", "true", true],
        ["development", "false", false],
    ])("in %s with LLM_TRACE_CONTENT=%s, recording content is %s", async (nodeEnv, value, expected) => {
        vi.stubEnv("NODE_ENV", nodeEnv);
        vi.stubEnv("LLM_TRACE_CONTENT", value);
        expect((await loadEnv()).LLM_TRACE_CONTENT).toBe(expected);
    });

    const agent = { LANGSMITH_AGENT_ID: "harness", LANGSMITH_AGENT_ENVIRONMENT: "local" };
    const loadWith = (values: Record<string, string>) => {
        for (const name of ["API_KEY", "AGENT_ID", "AGENT_ENVIRONMENT", "PROJECT"]) vi.stubEnv(`LANGSMITH_${name}`, undefined);
        vi.stubEnv("LANGSMITH_TRACING", "true");
        for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
        return loadEnv();
    };

    it.each([
        ["an agent", { LANGSMITH_API_KEY: "key", ...agent }],
        ["a project", { LANGSMITH_API_KEY: "key", LANGSMITH_PROJECT: "p" }],
    ])("accepts LangSmith settings with %s", async (_, values) => {
        expect(await loadWith(values)).toMatchObject({ LANGSMITH_TRACING: true });
    });

    it.each([
        ["no key", agent],
        ["no destination", { LANGSMITH_API_KEY: "key" }],
        ["half an agent", { LANGSMITH_API_KEY: "key", LANGSMITH_AGENT_ID: "harness" }],
        ["two destinations", { LANGSMITH_API_KEY: "key", LANGSMITH_PROJECT: "p", ...agent }],
    ])("rejects LangSmith settings with %s", async (_, values) => {
        await expect(loadWith(values)).rejects.toThrow("LANGSMITH_");
    });

    it("converts PORT to a number", async () => {
        vi.stubEnv("PORT", "8080");
        expect((await loadEnv()).PORT).toBe(8080);
    });

    it.each([
        ["PORT", "abc"],
        ["PORT", "70000"],
        ["DATABASE_URL", undefined],
        ["BETTER_AUTH_SECRET", ""],
        ["BETTER_AUTH_URL", "not-a-url"],
        ["ENCRYPTION_KEY", "too-short"],
    ])("names the variable when %s is %j", async (name, value) => {
        vi.stubEnv(name, value);
        await expect(loadEnv()).rejects.toThrow(name);
    });
});
