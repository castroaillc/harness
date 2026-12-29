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
    ])("names the variable when %s is %j", async (name, value) => {
        vi.stubEnv(name, value);
        await expect(loadEnv()).rejects.toThrow(name);
    });
});
