import type { Request } from "express";
import { z } from "zod";

/** An error whose message is safe to send to the client. */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly details?: unknown,
    ) {
        super(message);
        this.name = "HttpError";
    }
}

/** Validates part of a request, e.g. `parseInput(schema, req.body)`. Responds with 400 if invalid. */
export function parseInput<T extends z.ZodType>(schema: T, input: Request["body" | "query" | "params"]): z.output<T> {
    const result = schema.safeParse(input);
    if (!result.success) {
        throw new HttpError(400, "Validation failed", z.flattenError(result.error));
    }
    return result.data;
}
