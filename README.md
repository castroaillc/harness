# harness

A pnpm and Turborepo monorepo.

- `apps/web`: Next.js frontend, http://localhost:3000
- `apps/api`: Express API with Better Auth and Drizzle, http://localhost:3001. The web app proxies `/api/*` to it, so browser code should call `/api/...`
- `apps/voice`: speech server for voice calls, http://127.0.0.1:8880
- `packages/ui`: shared shadcn/ui components
- `packages/eslint-config`, `packages/typescript-config`: shared settings

## Setup

```bash
cp .env.example .env                     # Addresses, Postgres, pgAdmin and Grafana
cp apps/api/.env.example apps/api/.env   # API
# Fill in both files, then run it in production or development
```

## Running in production

This needs Docker Desktop on a Mac with Apple Silicon and 24 GB of memory. Turn on its model runner once, then start everything:

```bash
docker desktop enable model-runner
docker compose up -d --build   # also after changing the code
```

The first start downloads about 7 GB for the language model, and several more for the other images.

Open `https://<SITE_HOST>:3443` or `https://<SITE_IP>:3443` from any device on the network. Only the web app and its API are
reachable from there. pgAdmin, Grafana and Postgres listen on this Mac only. The database is updated when the API starts.

Everything runs in Docker except **Blender**, which is a desktop app. Open it on this Mac to use its tools.

**Language model:** Gemma 4 12B comes with the app, and every account has it as the default. Docker's model runner gives it the
Mac's GPU, which containers can't use. It leaves memory after five minutes without use, so the next reply takes about 20 seconds
longer. To use another model from [Docker Hub](https://hub.docker.com/u/ai), change `models` in `docker-compose.yml`. Pick one that
supports tools and images. You can still add Ollama and others under **Models**, with their usual `localhost` addresses.

To start again after a reboot, turn on **Start Docker Desktop when you sign in** in Docker's settings.

**Certificate warning:** the certificate comes from the app's own authority, which devices don't know. Accept the warning once on
each device, or remove it by installing and trusting this file there. Never share the rest of that folder.

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt harness.crt
```

**When the Mac's IP address changes,** update `SITE_IP` in `.env` and run `docker compose up -d`.

Use this only on a network you trust: anyone on it can create an account.

## Development

```bash
pnpm install
docker compose up -d postgres pgadmin monitoring voice
pnpm --filter api db:migrate
pnpm dev
```

To use the Docker model here too, run `docker desktop enable model-runner --tcp 12434` and set `DOCKER_MODEL` in `apps/api/.env`.

Development and production share the database.

### Using it from other devices

With `pnpm dev` running, start the HTTPS entry point in another terminal. Voice calls need HTTPS.

```bash
pnpm share
```

It prints the addresses to open and a `BETTER_AUTH_TRUSTED_ORIGINS` line. It uses the same port as production, so stop that
first with `docker compose stop caddy`. Put that line in `apps/api/.env` and restart `pnpm dev`,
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

Gemma 4 is set up for you in production. To add others, sign in, open **Models**, and connect Ollama, LM Studio, Anthropic, OpenAI, Google Gemini,
or any OpenAI-compatible URL. API keys are encrypted with `ENCRYPTION_KEY` before they are saved.

Local and custom URLs make the API server send requests to addresses users choose, so they are
off when `NODE_ENV=production`. `docker-compose.yml` turns them on, because it is meant for your own network.
Elsewhere, set `ALLOW_CUSTOM_LLM_URLS=true` only if you trust everyone who can sign up.

Providers are defined in `apps/api/src/llm/providers.ts`.

## Tools (Blender)

Models can use tools from the MCP servers listed in `apps/api/mcp.json`. It comes with Blender's official server,
which needs [uv](https://docs.astral.sh/uv/) and the **MCP** add-on from Blender Lab (`https://lab.blender.org/`).

1. Add your account's email to `TOOLS_ALLOWED_EMAILS` in `apps/api/.env`. Create the account first: emails aren't
   verified, so someone else could otherwise sign up with it. `*` allows every account, and with it anyone who can
   open the app can sign up and run code on this machine.
2. Open Blender. The add-on listens on port 9876. Another add-on on that port, such as `blender_mcp`, has to be turned off.
3. In the chat, choose a model and then **Blender** in the tools menu.

Tools marked read-only run by themselves. Everything else, such as running Python in Blender, shows you the input and waits
for you to press **Run**. Read the code first: it has full access to your files, not just to the scene.

**Local models:** Gemma 4 12B, the model that comes with the app, did best in our tests and runs next to Blender on a 24 GB Mac.
To run it in Ollama instead, note that Ollama loads models with a small context by default, which tool definitions nearly fill. Make a copy
with more room (it shares the original's files, so it takes no extra space), then connect it under **Models**:

```bash
printf 'FROM gemma4:12b\nPARAMETER num_ctx 32768\n' > Modelfile
ollama create gemma4-32k -f Modelfile
```

To see tool calls in Grafana, open **Explore → Tempo** and search for `{ span.gen_ai.operation.name = "execute_tool" }`.

## Voice calls

Talk to a model as if on the phone. Speech is recognized and spoken by the `voice` container. What you say is sent as text to the
model you chose, so with a local model nothing leaves the machine.

Choose a model in the chat and press the phone button. Just talk: a short pause ends your turn, and you can
interrupt at any time. Use headphones if the assistant interrupts itself through your speakers. Tools work too, but
**Run** always needs a click. Browsers allow the microphone only on `localhost` or HTTPS.

**Video:** turn the camera on during a call to show the model things. Each time you speak, it gets up to three pictures from while
you were talking, enough to see movement. Nothing is sent while you are quiet, and only the pictures from your latest turn are kept
in the conversation. The model has to support images: `gemma4` does. With a cloud model, the pictures go to its provider. They are
never written to traces, and neither are the prompts sent with them.

| Job | Model | License |
| --- | --- | --- |
| Speech to text | [Parakeet TDT 0.6B v2](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx) (English) | CC BY 4.0 |
| Text to speech | [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) (English) | CC BY 4.0 |
| Voices | [VCTK and Alba MacKenna](https://huggingface.co/kyutai/tts-voices) | CC BY 4.0 |

Both run on the CPU, and the container needs about 2 GB of memory. Pick a voice during a call to hear it. Voices are listed at the
top of `apps/voice/server.py`. Other voices in that collection have other licenses, and some don't allow commercial use.
After a change, run `docker compose up -d --build voice`.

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
