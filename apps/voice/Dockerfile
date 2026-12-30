# Build from this folder: docker build apps/voice
FROM ghcr.io/astral-sh/uv:0.11-python3.12-trixie-slim
RUN useradd --create-home app
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_NO_CACHE=1 HF_HUB_DISABLE_TELEMETRY=1
COPY pyproject.toml uv.lock ./
RUN uv sync --locked
ENV PATH=/app/.venv/bin:$PATH
USER app
COPY server.py ./
# Puts the models in the image and checks that they work, so starting needs no internet
RUN python -c "import server; server.load()"
ENV HF_HUB_OFFLINE=1
EXPOSE 8880
CMD ["python", "server.py"]
