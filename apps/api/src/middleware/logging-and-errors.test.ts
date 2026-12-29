import express from "express";
import { pino } from "pino";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../lib/http.js";
import { errorHandler } from "./error-handler.js";
import { requestLogger } from "./request-logger.js";

const logs = vi.hoisted((): string[] => []);

// Collect log lines in memory instead of printing them
vi.mock("../lib/logger.js", () => ({
    logger: pino({ level: "info" }, { write: (line: string) => void logs.push(line) }),
}));

const app = express();
app.use(requestLogger);
app.get("/ok", (_req, res) => {
    res.cookie("session", "secret-response-cookie").json({});
});
app.get("/http-error", () => {
    throw new HttpError(409, "Already exists", { field: "slug" });
});
app.get("/crash", async () => {
    throw new Error("secret database detail");
});
app.use(errorHandler);

beforeEach(() => {
    logs.length = 0;
});

describe("request logger", () => {
    it("logs the request without cookies, auth headers or query strings", async () => {
        const res = await request(app)
            .get("/ok?token=secret-query")
            .set("Cookie", "session=secret-cookie")
            .set("Authorization", "Bearer secret-header")
            .expect(200);

        expect(logs).toHaveLength(1);
        expect(JSON.parse(logs[0]!)).toMatchObject({
            req: { id: res.headers["x-request-id"], method: "GET", path: "/ok" },
            res: { statusCode: 200 },
        });
        expect(logs[0]).not.toContain("secret");
    });
});

describe("error handler", () => {
    it("sends the status, message and details of an HttpError", async () => {
        const res = await request(app).get("/http-error").expect(409);
        expect(res.body).toEqual({ error: { message: "Already exists", details: { field: "slug" } } });
    });

    it("logs unexpected errors but hides them from the client", async () => {
        const res = await request(app).get("/crash").expect(500);
        expect(res.body).toEqual({ error: { message: "Internal server error" } });
        expect(logs.join("")).toContain("secret database detail");
    });
});
