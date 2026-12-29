import { parseApiError } from "@/lib/client-api"

const sampleRate = 24_000
/** A head start, in seconds, so that playing doesn't catch up with loading. */
const headStart = 0.15

/** Reads sentences aloud, one after another. Each one starts playing while it is still being made. */
export class Speaker {
  private readonly context = new AudioContext({ sampleRate })
  private readonly sources = new Set<AudioBufferSourceNode>()
  private requests = new AbortController()
  private queue: Promise<void> = Promise.resolve()
  private waiting = 0
  private playUntil = 0

  constructor(
    private readonly options: {
      getVoice: () => string
      onChange: () => void
      onError: (error: unknown) => void
    }
  ) {}

  /** True from the first sound until everything has been said. */
  get speaking(): boolean {
    return this.sources.size > 0
  }

  /** True when there is nothing left to say. */
  get idle(): boolean {
    return this.waiting === 0 && this.sources.size === 0
  }

  say(text: string): void {
    const { signal } = this.requests
    this.waiting += 1
    // Fetch now, but play in order
    const audio = this.fetchSpeech(text, signal)
    audio.catch(() => {})
    this.queue = this.queue.then(async () => {
      try {
        const reader = (await audio).getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done || signal.aborted) break
          this.play(value)
        }
      } catch (error) {
        if (!signal.aborted) this.options.onError(error)
      } finally {
        if (!signal.aborted) {
          this.waiting -= 1
          this.options.onChange()
        }
      }
    })
  }

  /** Goes quiet, but remembers the rest. */
  pause(): void {
    void this.context.suspend()
  }

  resume(): void {
    void this.context.resume()
  }

  /** Goes quiet and forgets the rest. */
  clear(): void {
    this.requests.abort()
    this.requests = new AbortController()
    this.waiting = 0
    this.playUntil = 0
    for (const source of this.sources) {
      source.onended = null
      source.stop()
    }
    this.sources.clear()
    this.resume()
    this.options.onChange()
  }

  close(): void {
    this.clear()
    void this.context.close()
  }

  private async fetchSpeech(
    text: string,
    signal: AbortSignal
  ): Promise<ReadableStream<AudioBuffer>> {
    const res = await fetch("/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: this.options.getVoice() }),
      signal,
    })
    if (!res.ok || !res.body) throw new Error(parseApiError(await res.text()))
    // Load everything right away, even while earlier sentences are playing
    return res.body.pipeThrough(this.toBuffers())
  }

  /** Turns 16-bit samples into audio. Network chunks can end in the middle of a sample. */
  private toBuffers(): TransformStream<Uint8Array, AudioBuffer> {
    let rest = new Uint8Array(0)
    return new TransformStream<Uint8Array, AudioBuffer>(
      {
        transform: (chunk, controller) => {
          const bytes = new Uint8Array(rest.length + chunk.length)
          bytes.set(rest)
          bytes.set(chunk, rest.length)
          const count = bytes.length >> 1
          rest = bytes.slice(count * 2)
          if (count === 0) return
          const view = new DataView(bytes.buffer)
          const buffer = this.context.createBuffer(1, count, sampleRate)
          const samples = buffer.getChannelData(0)
          for (let i = 0; i < count; i++) {
            samples[i] = view.getInt16(i * 2, true) / 0x8000
          }
          controller.enqueue(buffer)
        },
      },
      undefined,
      { highWaterMark: Infinity }
    )
  }

  private play(buffer: AudioBuffer): void {
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    source.onended = () => {
      this.sources.delete(source)
      this.options.onChange()
    }
    const { currentTime } = this.context
    if (this.playUntil <= currentTime) this.playUntil = currentTime + headStart
    source.start(this.playUntil)
    this.playUntil += buffer.duration
    this.sources.add(source)
    this.options.onChange()
  }
}
