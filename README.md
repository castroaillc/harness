# harness

A pnpm and Turborepo monorepo.

- `apps/web`: Next.js frontend, http://localhost:3000
- `apps/api`: Express API with Better Auth and Drizzle, http://localhost:3001. The web app proxies `/api/*` to it, so browser code should call `/api/...`
- `apps/voice`: optional speech server for voice calls, http://127.0.0.1:8880
- `packages/ui`: shared shadcn/ui components
- `packages/eslint-config`, `packages/typescript-config`: shared settings

## Setup

```bash
cp .env.example .env                     # Postgres, pgAdmin and Grafana
cp apps/api/.env.example apps/api/.env   # API
# Fill in both files, then:
pnpm install
docker compose up -d
pnpm --filter api db:migrate
pnpm dev
```

## Using it from other devices

With `pnpm dev` running, start the HTTPS entry point in another terminal. Voice calls need HTTPS.

```bash
pnpm share
```

It prints the addresses to open and a `BETTER_AUTH_TRUSTED_ORIGINS` line. Put that line in `apps/api/.env` and restart `pnpm dev`,
or signing in fails. The certificate is self-signed, so each browser shows a warning the first time.

Use this only on a network you trust: anyone on it can reach the app and create an account.

## Commands

Run these from the root. They cover every app and package that has the script.

```bash
pnpm dev
pnpm build
pnpm test        # needs Postgres running
pnpm lint
pnpm typecheck
```

Database and auth schema commands belong to the API:

```bash
pnpm --filter api auth:generate   # after changing the Better Auth config
pnpm --filter api db:generate
pnpm --filter api db:migrate
```

## Connecting models

Sign in, open **Models**, and connect Ollama, LM Studio, Anthropic, OpenAI, Google Gemini,
or any OpenAI-compatible URL. API keys are encrypted with `ENCRYPTION_KEY` before they are saved.

Local and custom URLs make the API server send requests to addresses users choose, so they are
off when `NODE_ENV=production`. Set `ALLOW_CUSTOM_LLM_URLS=true` only if you trust everyone who can sign up.

Providers are defined in `apps/api/src/llm/providers.ts`.

## Tools (Blender)

Models can use tools from the MCP servers listed in `apps/api/mcp.json`. It comes with Blender's official server,
which needs [uv](https://docs.astral.sh/uv/) and the **MCP** add-on from Blender Lab (`https://lab.blender.org/`).

1. Add your account's email to `TOOLS_ALLOWED_EMAILS` in `apps/api/.env`. Create the account first: emails aren't
   verified, so someone else could otherwise sign up with it.
2. Open Blender. The add-on listens on port 9876. Another add-on on that port, such as `blender_mcp`, has to be turned off.
3. In the chat, choose a model and then **Blender** in the tools menu.

Tools marked read-only run by themselves. Everything else, such as running Python in Blender, shows you the input and waits
for you to press **Run**. Read the code first: it has full access to your files, not just to the scene.

**Local models:** `gemma4:12b` did best in our tests and runs next to Blender on a 24 GB Mac. Ollama loads models with a small context by default, which tool definitions nearly fill. Make a copy
with more room (it shares the original's files, so it takes no extra space), then connect it under **Models**:

```bash
printf 'FROM gemma4:12b\nPARAMETER num_ctx 32768\n' > Modelfile
ollama create gemma4-32k -f Modelfile
```

To see tool calls in Grafana, open **Explore → Tempo** and search for `{ span.gen_ai.operation.name = "execute_tool" }`.

## Voice calls

Talk to a model as if on the phone. Speech is recognized and spoken on your Mac. What you say is sent as text to the
model you chose, so with a local model nothing leaves the machine.

This needs a Mac with Apple Silicon and [uv](https://docs.astral.sh/uv/). Start the speech server in a second terminal:

```bash
pnpm voice   # downloads about 5 GB the first time
```

Then choose a model in the chat and press the phone button. Just talk: a short pause ends your turn, and you can
interrupt at any time. Use headphones if the assistant interrupts itself through your speakers. Tools work too, but
**Run** always needs a click. Browsers allow the microphone only on `localhost` or HTTPS.

| Job | Model | License |
| --- | --- | --- |
| Speech to text | `mlx-community/parakeet-tdt-0.6b-v2` (English) | CC-BY-4.0 |
| Text to speech | `mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit` | Apache 2.0 |

Models and voices are set at the top of `apps/voice/server.py`. Pick a voice during a call to hear it. For other European languages, `parakeet-tdt-0.6b-v3` understands 25, but the
voices are set up for English. The server accepts connections only from this machine. If you change its port with
`VOICE_PORT`, change `VOICE_URL` in `apps/api/.env` too.

## Monitoring

`docker compose up -d` also starts Grafana at http://localhost:3002, with no sign-in. The API sends it
a trace and metrics for every chat, as long as `OTEL_EXPORTER_OTLP_ENDPOINT` is set in `apps/api/.env`.

- **Dashboards → LLM**: calls, errors, response times and tokens by model, and recent chats
- **One chat**: click its span ID in the dashboard, or search for the `traceId` from the API logs in **Explore → Tempo**

Traces include the user's ID. In development they also include prompts and replies; set
`LLM_TRACE_CONTENT=false` to leave those out. They are off by default when `NODE_ENV=production`.

Anyone who can open this Grafana is an admin, so use it only on your own machine. In production, point
`OTEL_EXPORTER_OTLP_ENDPOINT` (and `OTEL_EXPORTER_OTLP_HEADERS`) at your own OpenTelemetry backend.

The dashboard is `monitoring/dashboards/llm.json`. Grafana picks up changes to it within seconds.

### LangSmith

[LangSmith](https://smith.langchain.com) shows each chat step by step and keeps eval results. It works next to Grafana or
instead of it: leave out `OTEL_EXPORTER_OTLP_ENDPOINT` to use only LangSmith.

1. In LangSmith, choose **+ New agent → Connect an existing agent** and give it the ID `harness`.
2. Create an API key in the LangSmith settings.
3. Set these in `apps/api/.env` and restart the API:

```bash
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=<your key>
LANGSMITH_AGENT_ID=harness
LANGSMITH_AGENT_ENVIRONMENT=local   # or development, staging, production
```

LangSmith is a cloud service. With `LLM_TRACE_CONTENT` on, which is the default in development, it receives prompts, replies,
code and Blender screenshots. With `LLM_TRACE_CONTENT=false` it gets only models, timings, token counts, errors and user IDs.

Requests from one conversation share a `thread_id`, so LangSmith's **Threads** view shows them together.

## Evals

The evals ask a model 12 Blender questions and check which tools it uses, its code and its answers. They use the chat's own
settings and the real tool definitions, but with made-up results: Blender isn't needed, and code from models is never run.

```bash
pnpm --filter api eval gemma4-32k qwen3-vl:8b-instruct            # compare Ollama models
EVAL_API_KEY=<key> pnpm --filter api eval --provider anthropic claude-opus-5-6
pnpm --filter api eval --local gemma4-32k                         # send nothing to LangSmith
```

With `LANGSMITH_API_KEY` set, each model becomes an experiment on the LangSmith dataset `harness-blender`, where you can compare
them side by side. Without it, results are only printed. They need `uv` and `python3`.

The cases are in `apps/api/src/evals/blender-cases.ts`, and each run copies changes to LangSmith. You can also add a
real chat to the dataset from its trace. Give it the input `{"prompt": "..."}` and an output such as `{"runsCode": true, "code": ["cube"]}`.

## Adding UI components

```bash
pnpm dlx shadcn@latest add dialog -c apps/web
```

```tsx
import { Button } from "@workspace/ui/components/button"
```
