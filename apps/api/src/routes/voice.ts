import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import express, { Router, type Request } from "express";
import { z } from "zod";
import { env } from "../lib/env.js";
import { HttpError, parseInput } from "../lib/http.js";
import { warmUp } from "../llm/chat.js";
import { getConnection, toSettings } from "../llm/connections.js";
import { toLogFields } from "../llm/errors.js";
import { getAuth, requireAuth } from "../middleware/auth.js";

/** Speech for voice calls, from the server in apps/voice. */
export const voiceRouter: Router = Router();

voiceRouter.use(requireAuth);

async function callVoiceServer(
    req: Request,
    path: string,
    init: RequestInit = {},
    dropped?: AbortSignal,
): Promise<globalThis.Response> {
    const timeout = AbortSignal.timeout(60_000);
    let res;
    try {
        const signal = dropped ? AbortSignal.any([timeout, dropped]) : timeout;
        res = await fetch(new URL(path, env.VOICE_URL), { ...init, signal });
    } catch (error) {
        if (dropped?.aborted) throw new HttpError(422, "Cancelled");
        req.log.warn({ err: error }, "Voice server unreachable");
        throw new HttpError(422, "The voice server isn't running. Start it with: docker compose up -d voice");
    }
    if (!res.ok) {
        req.log.warn({ status: res.status, body: (await res.text()).slice(0, 500) }, "Voice server failed");
        throw new HttpError(422, "The voice server couldn't handle that");
    }
    return res;
}

voiceRouter.get("/voices", async (req, res) => {
    res.json(await (await callVoiceServer(req, "/voices")).json());
});

/** Loads the chat's model if it runs locally. Call it when a voice call starts. */
voiceRouter.post("/warm-up", async (req, res) => {
    const { connectionId } = parseInput(z.object({ connectionId: z.uuid() }), req.body);
    const row = await getConnection(getAuth(req).user.id, connectionId);
    // The chat itself reports problems with the model
    await warmUp(toSettings(row), row.model).catch((error: unknown) =>
        req.log.warn(toLogFields(error), "Warming up the model failed"),
    );
    res.status(204).end();
});

/** Turns 16 kHz WAV audio into text. The limit is about five minutes. */
voiceRouter.post("/transcribe", express.raw({ type: "audio/wav", limit: "10mb" }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(415, "Send audio/wav");
    const answer = await callVoiceServer(req, "/transcribe", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: new Uint8Array(req.body),
    });
    res.json(await answer.json());
});

const speakSchema = z.object({ text: z.string().min(1).max(2000), voice: z.string().max(50) });

/** Turns text into 16-bit mono samples, sent while they are being made. */
voiceRouter.post("/speak", async (req, res) => {
    const body = JSON.stringify(parseInput(speakSchema, req.body));
    // Interrupting the assistant drops the request, and the voice server should stop too
    const dropped = new AbortController();
    res.on("close", () => dropped.abort());
    const answer = await callVoiceServer(
        req,
        "/speak",
        { method: "POST", headers: { "Content-Type": "application/json" }, body },
        dropped.signal,
    );
    const sampleRate = answer.headers.get("x-sample-rate");
    if (!answer.body || !sampleRate) throw new HttpError(422, "The voice server is outdated. Rebuild it with: docker compose up -d --build voice");
    res.type("audio/pcm").set("X-Sample-Rate", sampleRate);
    try {
        await pipeline(Readable.fromWeb(answer.body as ReadableStream), res);
    } catch (error) {
        if (!dropped.signal.aborted) req.log.warn({ err: error }, "Speech stopped halfway");
        res.destroy();
    }
});
