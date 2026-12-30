# Build from the repo root: docker build -f apps/api/Dockerfile .
FROM node:26-slim AS build
RUN npm install -g pnpm@12.31.0
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter api...
RUN pnpm --filter api build
# Only what is needed to run
RUN pnpm --filter api deploy --prod --legacy /out

FROM node:26-slim
# For the tool servers in mcp.json, which are Python programs fetched with git
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /uvx /usr/local/bin/
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /out/package.json /out/mcp.json ./
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/drizzle ./drizzle
COPY --from=build --chown=node:node /out/dist ./dist
USER node
# Fetches the tool servers now, so the first chat with tools doesn't wait for it
RUN node -e 'for (const s of Object.values(require("./mcp.json").mcpServers)) if (s.command === "uvx") require("child_process").execFileSync("uvx", [...s.args, "--help"], { stdio: "inherit" })'
EXPOSE 3001
CMD ["sh", "-c", "node dist/db/migrate.js && exec node dist/index.js"]
