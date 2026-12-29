import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";

describe("app", () => {
    it("reports healthy", async () => {
        const res = await request(app).get("/health").expect(200);
        expect(res.body).toEqual({ status: "ok" });
    });

    it("gives every response its own request ID", async () => {
        const first = await request(app).get("/health");
        const second = await request(app).get("/health");
        expect(first.headers["x-request-id"]).toMatch(/^[\da-f-]{36}$/);
        expect(second.headers["x-request-id"]).not.toBe(first.headers["x-request-id"]);
    });

    it.each(["/nope", "/api/nope"])("returns a JSON 404 for %s", async (path) => {
        const res = await request(app).get(path).expect(404);
        expect(res.body).toEqual({ error: { message: "Not found" } });
    });

    it("returns 400 for malformed JSON", async () => {
        const res = await request(app).post("/api/me").type("json").send("{oops").expect(400);
        expect(res.body.error.message).toEqual(expect.any(String));
    });
});
