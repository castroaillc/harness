"""Speech-to-text and text-to-speech for voice calls. Runs on the CPU, in a container.

Only the API should call this. It needs content types that web pages can't send to another site
without permission, which this server never gives.
"""

import asyncio
import io
import re
import wave
from collections.abc import AsyncIterator, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from functools import partial

import numpy as np
import onnx_asr
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import StreamingResponse
from num2words import num2words
from pocket_tts import TTSModel
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

# The first one is the default
VOICES = {
    "eve": "Eve (American)",
    "michael": "Michael (American)",
    "mary": "Mary (American)",
    "george": "George (American)",
    "alba": "Alba (Scottish)",
    "charles": "Charles (English)",
}
DEFAULT_VOICE = next(iter(VOICES))

LISTEN_RATE = 16_000
SPEAK_RATE = 24_000

# Separate, so that listening never waits for speaking
listener = ThreadPoolExecutor(max_workers=1)
speaker = ThreadPoolExecutor(max_workers=1)
models = {}
# One sentence at a time
speaking = asyncio.Lock()


def transcribe(wav: bytes) -> str:
    try:
        with wave.open(io.BytesIO(wav)) as file:
            if (file.getframerate(), file.getnchannels(), file.getsampwidth()) != (LISTEN_RATE, 1, 2):
                raise ValueError(f"Expected 16-bit mono at {LISTEN_RATE} Hz")
            samples = np.frombuffer(file.readframes(file.getnframes()), dtype="<i2")
    except (wave.Error, EOFError) as error:
        raise ValueError("Not a WAV file") from error
    return models["stt"].recognize(samples.astype(np.float32) / 32768, sample_rate=LISTEN_RATE).strip()


CURRENCIES = {"$": ("dollar", "cent"), "€": ("euro", "cent"), "£": ("pound", "pence")}


def spell_amounts(text: str) -> str:
    """The speech model reads most numbers well, but not amounts of money."""

    def spell(match: re.Match[str]) -> str:
        sign, whole, part, scale = match.groups()
        unit, small = CURRENCIES[sign]
        count = int(whole.replace(",", ""))
        if scale:
            number = f"{count}.{part}" if part else str(count)
            return f"{num2words(float(number) if part else count)} {scale} {unit}s"
        words = f"{num2words(count)} {unit}{'' if count == 1 else 's'}"
        if part and int(part):
            cents = int(part.ljust(2, "0"))
            words += f" and {num2words(cents)} {small if cents == 1 or small == 'pence' else small + 's'}"
        return words

    return re.sub(r"([$€£])(\d[\d,]*)(?:\.(\d{1,2}))?(?!\d)(?:\s+(thousand|million|billion|trillion)\b)?", spell, text)


def speak(text: str, voice: str) -> Iterator[bytes]:
    """Yields 16-bit mono samples while they are being made."""
    for chunk in models["tts"].generate_audio_stream(models["voices"][voice], spell_amounts(text)):
        yield (np.clip(chunk.numpy().reshape(-1), -1, 1) * 32767).astype("<i2").tobytes()


def load() -> None:
    torch.set_num_threads(4)
    models["stt"] = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2", quantization="int8")
    # Compressed weights are 40% faster
    models["tts"] = TTSModel.load_model(quantize=True)
    models["voices"] = {voice: models["tts"].get_state_for_audio_prompt(voice) for voice in VOICES}
    # The first use is slow, so do it now. This also checks that both work.
    for _ in speak("Ready.", DEFAULT_VOICE):
        pass
    models["stt"].recognize(np.zeros(LISTEN_RATE, dtype=np.float32), sample_rate=LISTEN_RATE)
    print("Voice is ready.", flush=True)


async def run(worker: ThreadPoolExecutor, function, *args):
    try:
        return await asyncio.get_running_loop().run_in_executor(worker, partial(function, *args))
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await asyncio.get_running_loop().run_in_executor(speaker, load)
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "voice"])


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
    return {"text": await run(listener, transcribe, await request.body())}


async def stream_speech(text: str, voice: str) -> AsyncIterator[bytes]:
    async with speaking:
        audio = speak(text, voice)
        try:
            while (chunk := await run(speaker, next, audio, None)) is not None:
                yield chunk
        finally:
            # Also when the caller hangs up halfway
            speaker.submit(audio.close)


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
    uvicorn.run(app, host="0.0.0.0", port=8880, access_log=False)
