import { pino } from "pino";
import { env } from "./env.js";

// Readable output in a dev terminal, JSON everywhere else
const pretty = env.NODE_ENV === "development" && process.stdout.isTTY;

export const logger = pino({
    level: env.LOG_LEVEL,
    ...(pretty && { transport: { target: "pino-pretty", options: { ignore: "pid,hostname" } } }),
});
