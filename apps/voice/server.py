"""Speech-to-text and text-to-speech for voice calls, on this Mac's GPU.

Only the API should call this. It listens on localhost, and needs content types that web pages
can't send to another site without permission, which this server never gives.
"""

import asyncio
import io
import os
from collections.abc import AsyncIterator, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from functools import partial

import mlx.core as mx
import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from mlx_audio.audio_io import read
from mlx_audio.stt.utils import load_model as load_stt
from mlx_audio.tts.utils import load_model as load_tts
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

STT_MODEL = "mlx-community/parakeet-tdt-0.6b-v2"
TTS_MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit"
# The first one is the default
VOICES = {
    "aiden": "Aiden (American)",
    "ryan": "Ryan (lively)",
    "serena": "Serena (gentle)",
    "vivian": "Vivian (bright)",
}
DEFAULT_VOICE = next(iter(VOICES))

LISTEN_RATE = 16_000
SPEAK_RATE = 24_000
# Seconds of audio to make at a time
CHUNK = 0.4
# The model is quieter than most audio
GAIN = 1.6

# MLX models have to be used from the thread that loaded them
worker = ThreadPoolExecutor(max_workers=1)
models = {}
# One sentence at a time. Speech recognition gets its turn between two chunks.
speaking = asyncio.Lock()


def transcribe(wav: bytes) -> str:
    samples, rate = read(io.BytesIO(wav))
    if rate != LISTEN_RATE:
        raise ValueError(f"Expected {LISTEN_RATE} Hz")
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    return models["stt"].generate(mx.array(audio)).text.strip()


def speak(text: str, voice: str) -> Iterator[bytes]:
    """Yields 16-bit mono samples while they are being made."""
    parts = models["tts"].generate(
        text=text, voice=voice, lang_code="English", stream=True, streaming_interval=CHUNK
    )
    for part in parts:
        audio = np.asarray(part.audio, dtype=np.float32).reshape(-1)
        yield (np.clip(audio * GAIN, -1, 1) * 32767).astype("<i2").tobytes()


def load() -> None:
    print("Loading the voice models. The first time, this downloads about 5 GB.", flush=True)
    # Unused memory goes back to the system, because the language model needs it
    mx.set_cache_limit(256 * 1024 * 1024)
    models["stt"] = load_stt(STT_MODEL)
    models["tts"] = load_tts(TTS_MODEL)
    # The first use is slow, so do it now. This also checks that both work.
    for _ in speak("Ready.", DEFAULT_VOICE):
        pass
    models["stt"].generate(mx.zeros(LISTEN_RATE))
    print("Voice is ready.", flush=True)


async def run(function, *args):
    try:
        return await asyncio.get_running_loop().run_in_executor(worker, partial(function, *args))
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await asyncio.get_running_loop().run_in_executor(worker, load)
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    voice: str = DEFAULT_VOICE


@app.get("/voices")
def list_voices():
    return {"voices": [{"id": id, "name": name} for id, name in VOICES.items()]}


@app.post("/transcribe")
async def post_transcribe(request: Request):
    if request.headers.get("content-type") != "audio/wav":
        raise HTTPException(415, "Send audio/wav")
    return {"text": await run(transcribe, await request.body())}


async def stream_speech(text: str, voice: str) -> AsyncIterator[bytes]:
    async with speaking:
        audio = speak(text, voice)
        try:
            while (chunk := await run(next, audio, None)) is not None:
                yield chunk
        finally:
            # Also when the caller hangs up halfway
            worker.submit(audio.close)


@app.post("/speak")
async def post_speak(request: Request, body: SpeakRequest):
    if request.headers.get("content-type") != "application/json":
        raise HTTPException(415, "Send application/json")
    # A browser may remember a voice that is gone
    voice = body.voice if body.voice in VOICES else DEFAULT_VOICE
    return StreamingResponse(
        stream_speech(body.text, voice), media_type="audio/pcm", headers={"X-Sample-Rate": str(SPEAK_RATE)}
    )


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("VOICE_PORT", "8880")), access_log=False)
