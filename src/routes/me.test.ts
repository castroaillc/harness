import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../app.js";
import { signUp } from "../test/helpers.js";

describe("/api/me", () => {
    it("requires a session", async () => {
        const res = await request(app).get("/api/me").expect(401);
        expect(res.body).toEqual({ error: { message: "Unauthorized" } });
        await request(app).patch("/api/me").send({ name: "Nope" }).expect(401);
    });

    it("rejects a made-up session cookie", async () => {
        await request(app).get("/api/me").set("Cookie", "better-auth.session_token=fake.signature").expect(401);
    });

    it("returns the signed-in user", async () => {
        const { agent, credentials } = await signUp();
        const res = await agent.get("/api/me").expect(200);
        expect(res.body.user).toMatchObject({ name: credentials.name, email: credentials.email });
    });

    it("saves a trimmed name for the signed-in user only", async () => {
        const [alice, bob] = await Promise.all([signUp(), signUp()]);

        const res = await alice.agent.patch("/api/me").send({ name: "  Alice  " }).expect(200);
        expect(res.body.user.name).toBe("Alice");

        expect((await alice.agent.get("/api/me")).body.user.name).toBe("Alice");
        expect((await bob.agent.get("/api/me")).body.user.name).toBe(bob.credentials.name);
    });

    it.each([
        ["an empty name", { name: "   " }],
        ["a name that is too long", { name: "a".repeat(101) }],
        ["a name of the wrong type", { name: 42 }],
        ["unknown fields", { name: "Valid", emailVerified: true }],
        ["no body", undefined],
    ])("rejects %s", async (_case, body) => {
        const { agent, credentials } = await signUp();
        const res = await agent.patch("/api/me").send(body).expect(400);
        expect(res.body.error).toMatchObject({ message: "Validation failed", details: expect.any(Object) });
        expect((await agent.get("/api/me")).body.user.name).toBe(credentials.name);
    });
});
