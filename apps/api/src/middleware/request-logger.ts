import { randomUUID } from "node:crypto";
import { pinoHttp } from "pino-http";
import { logger } from "../lib/logger.js";

/** Logs each request and adds `req.log`, a logger tagged with the request ID. */
export const requestLogger = pinoHttp({
    logger,
    genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader("X-Request-Id", id);
        return id;
    },
    // Docker asks every few seconds
    autoLogging: { ignore: (req) => req.url === "/health" },
    customLogLevel: (_req, res, error) => {
        if (error || res.statusCode >= 500) return "error";
        return res.statusCode >= 400 ? "warn" : "info";
    },
    // Headers and query strings are left out because they can carry cookies and tokens
    serializers: {
        req: (req) => ({ id: req.id, method: req.method, path: req.url.split("?")[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
    },
});
