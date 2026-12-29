import { betterAuth } from "better-auth";
import { openAPI } from "better-auth/plugins";
import { Pool } from "pg";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db/index.js";
import { logger } from "./logger.js";

export const auth = betterAuth({
    logger: {
        log: (level, message, ...args) => {
            logger[level]({ component: "better-auth", ...(args.length > 0 && { args }) }, message);
        },
    },
    database: drizzleAdapter(db, {
        provider: "pg", // or "mysql", "sqlite"
    }),
    emailAndPassword:{
        enabled:true
    },
    plugins: [openAPI()],
    // Tracing is for LLM calls. Otherwise every session check would add its own trace.
    experimental: { instrumentation: { enabled: false } },
});