import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../lib/http.js";

export const notFound: RequestHandler = () => {
    throw new HttpError(404, "Not found");
};

/** Reads the status from HttpError, Express body-parser errors and Better Auth API errors. */
function getStatus(error: unknown): number {
    if (error instanceof Error) {
        const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
        for (const value of [status, statusCode]) {
            if (typeof value === "number" && value >= 400 && value < 600) return value;
        }
    }
    return 500;
}

// Express recognises error handlers by their four parameters, so keep `next`
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) {
        next(error);
        return;
    }

    const status = getStatus(error);
    if (status >= 500) {
        req.log.error({ err: error }, "Unhandled error");
        res.status(status).json({ error: { message: "Internal server error" } });
        return;
    }

    res.status(status).json({
        error: {
            message: error.message,
            ...(error instanceof HttpError && error.details !== undefined && { details: error.details }),
        },
    });
};
