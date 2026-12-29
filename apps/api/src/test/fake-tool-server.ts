// A small MCP server for tests. "write" adds to the file given as an argument; "read" returns what it was sent.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const inputSchema = { type: "object", properties: { text: { type: "string" }, size: { type: "number" } } };
const tools = [
    { name: "read", description: "Read", inputSchema, annotations: { readOnlyHint: true } },
    { name: "write", description: "Write", inputSchema },
    { name: "hidden", description: "Not allowed by the config", inputSchema },
];

type Params = { protocolVersion: string; name: string; arguments: { text: string } };

const handlers: Record<string, (params: Params) => object> = {
    initialize: ({ protocolVersion }) => ({
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake", version: "1" },
        instructions: "Use the fake tools.",
    }),
    "tools/list": () => ({ tools }),
    "tools/call": ({ name, arguments: input }) => {
        if (name === "write") appendFileSync(process.argv[2]!, `${input.text}\n`);
        return { content: [{ type: "text", text: `${name}: ${JSON.stringify(input)}` }] };
    },
};

createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line) as { id?: number; method: string; params: Params };
    if (id === undefined) return;
    const handler = handlers[method];
    const reply = handler ? { result: handler(params) } : { error: { code: -32601, message: "Method not found" } };
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...reply })}\n`);
});
