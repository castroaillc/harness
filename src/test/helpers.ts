import { randomUUID } from "node:crypto";
import request from "supertest";
import { app } from "../app.js";

/** A client that keeps cookies between requests, like a browser. */
export function createAgent() {
    // Better Auth checks the Origin header on requests that carry cookies
    return request.agent(app).set("Origin", "http://localhost:3000");
}

/** Unique per call, so test files can share the database and run in parallel. */
export function newCredentials() {
    return { name: "Test User", email: `${randomUUID()}@example.com`, password: "correct-password" };
}

export async function signUp() {
    const agent = createAgent();
    const credentials = newCredentials();
    await agent.post("/api/auth/sign-up/email").send(credentials).expect(200);
    return { agent, credentials };
}
