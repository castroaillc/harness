import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Uses TEST_DATABASE_URL, or the DATABASE_URL server with "_test" added to the database name. */
function getTestDatabaseUrl(): string {
    if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
    if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL or TEST_DATABASE_URL to run the tests");
    const url = new URL(process.env.DATABASE_URL);
    url.pathname += "_test";
    return url.toString();
}

// Set here so the global setup and the test workers both get these values
Object.assign(process.env, {
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: getTestDatabaseUrl(),
    BETTER_AUTH_SECRET: "test-only-secret-that-is-long-enough",
    BETTER_AUTH_URL: "http://localhost:3000",
    ENCRYPTION_KEY: Buffer.alloc(32, "test").toString("base64"),
});

export default defineConfig({
    test: {
        include: ["src/**/*.test.ts"],
        globalSetup: "src/test/global-setup.ts",
    },
});
