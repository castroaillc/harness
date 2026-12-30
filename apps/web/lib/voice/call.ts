import type { MicVAD } from "@ricky0123/vad-web"

import { api, getErrorMessage, parseApiError } from "@/lib/client-api"
import { Camera } from "./camera"
import { Speaker } from "./speaker"
import { isFiller, nextSpeech } from "./speech-text"
import { encodeWav } from "./wav"

export type CallStatus =
  "connecting" | "listening" | "hearing" | "thinking" | "speaking" | "approval"

export type CallState = {
  status: CallStatus
  muted: boolean
  error: string | null
  startedAt: number | null
  /** Set while the camera is on. */
  camera: Camera | null
}

/** The part of the chat that a call needs. */
export type ChatSnapshot = {
  /** The last reply, or null when the user spoke last. */
  reply: { id: string; text: string } | null
  busy: boolean
  /** The model wants to run something that the user has to allow on screen. */
  needsApproval: boolean
}

type CallOptions = {
  connectionId: string
  voice: string
  /**
   * Sends what the user said, stopping any reply that is still being written.
   * With `continued`, it belongs to the user's last message, because they only paused.
   * `pictures` are data URLs from the camera, oldest first.
   */
  onUserSpeech: (
    text: string,
    continued: boolean,
    pictures: string[]
  ) => Promise<void>
}

const greeting = "Hi! What can I help you with?"
const voiceSample = "Hi there! This is how I sound. What do you think?"
/** Said when a reply takes long, so the line doesn't seem dead. */
const holdOn = "One moment."
const holdOnAfterMs = 3500
/** Each turn sends the start and middle in low detail, to show movement, and the end in high detail. */
const lowDetail = 512
const highDetail = 768

/** A voice call: listens for speech, sends it to the chat, and reads the replies aloud. */
export class VoiceCall {
  private state: CallState = {
    status: "connecting",
    muted: false,
    error: null,
    startedAt: null,
    camera: null,
  }
  private readonly listeners = new Set<() => void>()
  private readonly speaker: Speaker
  private vad: MicVAD | null = null
  private chat: ChatSnapshot = {
    reply: null,
    busy: false,
    needsApproval: false,
  }
  /** How much of which reply has been read aloud. */
  private read: { id: string | null; end: number } = { id: null, end: 0 }
  private hearing = false
  private transcribing = 0
  /** True from sending what the user said until the reply can be heard. */
  private unanswered = false
  private sending: Promise<void> = Promise.resolve()
  private holdOnTimer: ReturnType<typeof setTimeout> | undefined
  private ended = false
  /** Taken every second while the user talks. */
  private pictures: string[] = []
  private pictureTimer: ReturnType<typeof setInterval> | undefined

  constructor(private readonly options: CallOptions) {
    // Browsers allow sound only if this starts from a click
    this.speaker = new Speaker({
      getVoice: () => this.options.voice,
      onChange: () => this.refresh(),
      onError: (error) => this.setState({ error: getErrorMessage(error) }),
    })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = (): CallState => this.state

  setVoice(voice: string): void {
    this.options.voice = voice
    // Let the user hear it, unless something else is going on
    if (this.getStatus() === "listening") this.speaker.say(voiceSample)
  }

  async start(): Promise<void> {
    try {
      const [{ MicVAD }] = await Promise.all([
        import("@ricky0123/vad-web"),
        // Fails early, with a helpful message, when the voice server isn't running
        api("GET", "/api/voice/voices"),
      ])
      // Slow only when the model isn't in memory yet. The greeting covers most of it.
      const warm = api("POST", "/api/voice/warm-up", {
        connectionId: this.options.connectionId,
      }).catch(() => {})
      const vad = await MicVAD.new({
        model: "v5",
        baseAssetPath: "/voice/",
        onnxWASMBasePath: "/voice/",
        startOnLoad: false,
        // How long a pause ends the user's turn
        redemptionMs: 600,
        preSpeechPadMs: 300,
        minSpeechMs: 200,
        onSpeechStart: () => {},
        onSpeechRealStart: () => this.handleSpeechStart(),
        onSpeechEnd: (audio) => this.handleSpeechEnd(audio),
      })
      if (this.ended) return void vad.destroy()
      this.vad = vad
      await vad.start()
      if (this.ended) return void vad.destroy()
      this.setState({ startedAt: Date.now() })
      this.speaker.say(greeting)
      this.refresh()
      await warm
    } catch (error) {
      if (this.ended) return
      this.setState({ error: describeStartError(error) })
    }
  }

  async setMuted(muted: boolean): Promise<void> {
    this.setState({ muted })
    this.hearing = false
    clearInterval(this.pictureTimer)
    this.speaker.resume()
    this.refresh()
    try {
      await (muted ? this.vad?.pause() : this.vad?.start())
    } catch (error) {
      this.setState({ muted: true, error: describeStartError(error) })
    }
  }

  /** Turns the camera on or off, or switches to another one. */
  async setCamera(on: boolean, deviceId?: string): Promise<void> {
    this.state.camera?.close()
    this.setState({ camera: null })
    if (!on) return
    try {
      const camera = await Camera.open(deviceId)
      // The call may have ended, or the button been pressed twice, in the meantime
      if (this.ended || this.state.camera) return camera.close()
      camera.onLost(() => {
        if (this.state.camera === camera) this.setState({ camera: null })
      })
      this.setState({ camera, error: null })
    } catch (error) {
      if (!this.ended) this.setState({ error: describeCameraError(error) })
    }
  }

  async switchCamera(): Promise<void> {
    const next = await this.state.camera?.getNextId()
    if (next) await this.setCamera(true, next)
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    clearInterval(this.pictureTimer)
    this.state.camera?.close()
    clearTimeout(this.holdOnTimer)
    this.speaker.close()
    void this.vad?.destroy()
    this.listeners.clear()
  }

  /** Call this whenever the chat changes. */
  update(chat: ChatSnapshot): void {
    if (this.ended) return
    const askApproval = chat.needsApproval && !this.chat.needsApproval
    this.chat = chat
    // Don't read what was written before the call
    if (this.state.startedAt === null) this.skipReply()
    // Nothing is read until what the user just said has been sent
    if (chat.reply && this.transcribing === 0) {
      const { id, text } = chat.reply
      if (this.read.id !== id) this.read = { id, end: 0 }
      let speech
      while ((speech = nextSpeech(text, this.read.end, !chat.busy))) {
        this.read.end = speech.end
        if (speech.text) this.speaker.say(speech.text)
      }
    }
    if (askApproval) {
      this.speaker.say(
        "I need your permission for this. Please check the screen."
      )
    }
    this.refresh()
  }

  private handleSpeechStart(): void {
    // The answer has to be a click: speech is too easy to mishear
    if (this.ended || this.chat.needsApproval) return
    this.hearing = true
    // Only pause for now. It may be a cough.
    this.speaker.pause()
    this.startPictures()
    this.refresh()
  }

  private async handleSpeechEnd(audio: Float32Array): Promise<void> {
    if (this.ended || !this.hearing) return
    this.hearing = false
    this.transcribing += 1
    const pictures = this.finishPictures()
    this.refresh()
    try {
      const text = await transcribe(audio)
      if (this.ended) return
      // An approval may have come up while the user was talking. It needs a click first.
      if (isFiller(text) || this.chat.needsApproval) {
        // Unless the user has started talking again
        if (!this.hearing) this.speaker.resume()
        return
      }
      const continued = this.unanswered
      this.unanswered = true
      this.speaker.clear()
      if (this.hearing) this.speaker.pause()
      this.skipReply()
      this.setState({ error: null })
      // In order, in case the user says two things quickly
      this.sending = this.sending.then(() =>
        this.options.onUserSpeech(text, continued, pictures)
      )
      await this.sending
      clearTimeout(this.holdOnTimer)
      this.holdOnTimer = setTimeout(() => {
        const waiting = this.getStatus() === "thinking" && this.chat.busy
        if (waiting && this.speaker.idle) this.speaker.say(holdOn)
      }, holdOnAfterMs)
    } catch (error) {
      if (!this.ended) this.setState({ error: getErrorMessage(error) })
      this.speaker.resume()
    } finally {
      this.transcribing -= 1
      if (!this.ended) this.update(this.chat)
    }
  }

  private startPictures(): void {
    clearInterval(this.pictureTimer)
    this.pictures = []
    const take = () => {
      const picture = this.state.camera?.capture(lowDetail)
      if (picture) this.pictures.push(picture)
    }
    take()
    this.pictureTimer = setInterval(take, 1000)
  }

  private finishPictures(): string[] {
    clearInterval(this.pictureTimer)
    const last = this.state.camera?.capture(highDetail)
    // Turned off while talking, so the user may not want to share what it saw
    if (!last) return []
    const middle = Math.floor(this.pictures.length / 2)
    const earlier = this.pictures.filter((_, i) => i === 0 || i === middle)
    return [...earlier, last]
  }

  /** Never reads the rest of this reply, even if more of it arrives. */
  private skipReply(): void {
    const { reply } = this.chat
    if (reply) this.read = { id: reply.id, end: Infinity }
  }

  private refresh(): void {
    if (this.ended) return
    // While the user talks, the speaker is paused, so they haven't heard anything new
    if (this.speaker.speaking && !this.hearing && this.transcribing === 0) {
      this.unanswered = false
    }
    this.setState({ status: this.getStatus() })
  }

  private getStatus(): CallStatus {
    if (this.state.startedAt === null) return "connecting"
    if (this.hearing) return "hearing"
    if (this.transcribing > 0) return "thinking"
    if (this.speaker.speaking) return "speaking"
    if (this.chat.needsApproval) return "approval"
    if (this.chat.busy || !this.speaker.idle) return "thinking"
    return "listening"
  }

  private setState(change: Partial<CallState>): void {
    const next = { ...this.state, ...change }
    const same = (Object.keys(change) as (keyof CallState)[]).every(
      (key) => this.state[key] === next[key]
    )
    if (same) return
    this.state = next
    for (const listener of this.listeners) listener()
  }
}

async function transcribe(audio: Float32Array): Promise<string> {
  const res = await fetch("/api/voice/transcribe", {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: encodeWav(audio, 16_000),
  })
  const body = await res.text()
  if (!res.ok) throw new Error(parseApiError(body))
  return (JSON.parse(body) as { text: string }).text
}

function describeStartError(error: unknown): string {
  if (error instanceof DOMException || !navigator.mediaDevices) {
    const name = error instanceof DOMException ? error.name : ""
    if (name === "NotAllowedError")
      return "Allow this site to use your microphone, then call again."
    if (name === "NotFoundError") return "No microphone found."
    if (!navigator.mediaDevices)
      return "Browsers only allow the microphone on localhost or HTTPS."
  }
  return getErrorMessage(error)
}

function describeCameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ""
  if (name === "NotAllowedError")
    return "Allow this site to use your camera, then turn it on again."
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera found."
  if (name === "NotReadableError")
    return "Another app is using the camera. Close it, then try again."
  return describeStartError(error)
}
