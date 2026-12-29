import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

type ChatRequest = { headers: IncomingHttpHeaders; body: { model: string; messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[]; stream_options?: { include_usage?: boolean }; reasoning_effort?: string } };

/** A small OpenAI-compatible server. It needs the API key "good-key", if a key is sent at all. */
export async function startFakeProvider() {
    const chats: ChatRequest[] = [];
    let onDisconnect: () => void;
    const disconnected = new Promise<void>((resolve) => (onDisconnect = resolve));

    const server = createServer(async (req, res) => {
        const { authorization } = req.headers;
        if (authorization && authorization !== "Bearer good-key") {
            res.writeHead(401, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: `Bad key: ${authorization}` } }));
            return;
        }
        if (req.url === "/v1/models") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ data: [{ id: "model-b" }, { id: "model-a" }] }));
            return;
        }
        if (req.url === "/v1/chat/completions") {
            let text = "";
            for await (const chunk of req) text += chunk;
            const body = JSON.parse(text) as ChatRequest["body"];
            chats.push({ headers: req.headers, body });

            res.writeHead(200, { "Content-Type": "text/event-stream" });
            const last = body.messages.at(-1);
            const send = (delta: object, finish_reason: string | null = null) =>
                res.write(
                    `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
                );
            // Asked to "call read", this model calls the tool "read"
            const [, name] = /^call (\w+)$/.exec(last?.role === "user" ? String(last.content) : "") ?? [];
            if (name) {
                const call = { name, arguments: JSON.stringify({ text: "from the model", size: 1 }) };
                send({ role: "assistant", tool_calls: [{ index: 0, id: "call-1", type: "function", function: call }] });
                send({}, "tool_calls");
                res.end("data: [DONE]\n\n");
                return;
            }
            send({ role: "assistant", content: "Hello" });
            if (body.model === "never-finishes") {
                res.on("close", () => onDisconnect());
                return;
            }
            send({ content: " there" });
            send({}, "stop");
            if (body.stream_options?.include_usage) {
                const usage = { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 };
                res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [], usage })}\n\n`);
            }
            res.end("data: [DONE]\n\n");
            return;
        }
        res.writeHead(404).end();
    });

    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return {
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
        /** Chat requests received so far. */
        chats,
        /** Resolves when a client drops a "never-finishes" chat. */
        disconnected,
        close: () => {
            server.closeAllConnections();
            server.close();
        },
    };
}
