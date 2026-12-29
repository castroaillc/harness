import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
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

/** Starts a chat, then disconnects after the first part of the reply. Supertest can't do this. */
export async function abandonChat(credentials: { email: string; password: string }, body: object) {
    const server = app.listen(0);
    await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const headers = { "Content-Type": "application/json", Origin: "http://localhost:3000" };
    const signIn = await fetch(`${url}/api/auth/sign-in/email`, {
        method: "POST",
        headers,
        body: JSON.stringify(credentials),
    });
    const cookie = signIn.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");

    const abort = new AbortController();
    const res = await fetch(`${url}/api/llm/chat`, {
        method: "POST",
        headers: { ...headers, cookie },
        body: JSON.stringify(body),
        signal: abort.signal,
    });
    await res.body!.getReader().read();
    abort.abort();
    server.close();
}
