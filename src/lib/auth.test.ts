import { describe, expect, it } from "vitest";
import { createAgent, newCredentials, signUp } from "../test/helpers.js";

describe("email and password auth", () => {
    it("signs a new user in on sign-up", async () => {
        const { agent, credentials } = await signUp();
        const res = await agent.get("/api/auth/get-session").expect(200);
        expect(res.body.user.email).toBe(credentials.email);
    });

    it("signs in an existing user", async () => {
        const { credentials } = await signUp();
        const agent = createAgent();
        await agent.post("/api/auth/sign-in/email").send(credentials).expect(200);
        await agent.get("/api/me").expect(200);
    });

    it("rejects a wrong password", async () => {
        const { credentials } = await signUp();
        const agent = createAgent();
        await agent
            .post("/api/auth/sign-in/email")
            .send({ ...credentials, password: "wrong-password" })
            .expect(401);
        await agent.get("/api/me").expect(401);
    });

    it("rejects an email that is already registered", async () => {
        const { credentials } = await signUp();
        await createAgent().post("/api/auth/sign-up/email").send(credentials).expect(422);
    });

    it("rejects a short password", async () => {
        await createAgent()
            .post("/api/auth/sign-up/email")
            .send({ ...newCredentials(), password: "short" })
            .expect(400);
    });

    it("ends the session on sign-out", async () => {
        const { agent } = await signUp();
        await agent.get("/api/me").expect(200);
        await agent.post("/api/auth/sign-out").send({}).expect(200);
        await agent.get("/api/me").expect(401);
    });
});
