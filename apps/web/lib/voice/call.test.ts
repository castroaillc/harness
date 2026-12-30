import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { VoiceCall, type ChatSnapshot } from "./call"

type VadOptions = {
  onSpeechRealStart: () => void
  onSpeechEnd: (audio: Float32Array) => Promise<void>
}

const mocks = vi.hoisted(() => ({
  vad: null as unknown as VadOptions,
  said: [] as string[],
  speaker: { paused: false, speaking: false, onChange: () => {} },
  camera: { open: 0, taken: 0, lost: () => {}, error: null as Error | null },
}))

vi.mock("./camera", () => ({
  Camera: {
    open: async () => {
      if (mocks.camera.error) throw mocks.camera.error
      mocks.camera.open += 1
      return {
        capture: (size: number) => `${size}:${++mocks.camera.taken}`,
        onLost: (listener: () => void) => (mocks.camera.lost = listener),
        getNextId: async () => "other",
        close: () => (mocks.camera.open -= 1),
      }
    },
  },
}))

vi.mock("@ricky0123/vad-web", () => ({
  MicVAD: {
    new: async (options: VadOptions) => {
      mocks.vad = options
      return { start: async () => {}, pause: async () => {}, destroy() {} }
    },
  },
}))

// Everything said keeps playing until it is cleared
vi.mock("./speaker", () => ({
  Speaker: class {
    constructor({ onChange }: { onChange: () => void }) {
      mocks.speaker.onChange = onChange
    }
    get speaking() {
      return mocks.speaker.speaking
    }
    get idle() {
      return !mocks.speaker.speaking
    }
    say(text: string) {
      mocks.said.push(text)
      mocks.speaker.speaking = true
      mocks.speaker.onChange()
    }
    pause() {
      mocks.speaker.paused = true
    }
    resume() {
      mocks.speaker.paused = false
    }
    clear() {
      mocks.speaker.speaking = false
      mocks.speaker.paused = false
    }
    close() {}
  },
}))

let heard = ""
const onUserSpeech = vi.fn(
  async (_text: string, _continued: boolean, _pictures: string[]) => {}
)
let call: VoiceCall

const chat = (
  text: string | null,
  { id = "1", busy = false, needsApproval = false } = {}
): ChatSnapshot => ({
  reply: text === null ? null : { id, text },
  busy,
  needsApproval,
})

async function userSays(text: string) {
  heard = text
  mocks.vad.onSpeechRealStart()
  await mocks.vad.onSpeechEnd(new Float32Array(160))
}

beforeEach(async () => {
  vi.useFakeTimers()
  onUserSpeech.mockClear()
  mocks.said = []
  Object.assign(mocks.camera, { open: 0, taken: 0, error: null })
  Object.assign(mocks.speaker, { paused: false, speaking: false })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(url.endsWith("/transcribe") ? { text: heard } : {})
    )
  )
  call = new VoiceCall({ connectionId: "c", voice: "v", onUserSpeech })
  call.update(chat("Written before the call.", { id: "old" }))
  await call.start()
})
afterEach(() => {
  call.end()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("greets the user, without reading what was written before", () => {
  call.update(chat("Written before the call.", { id: "old" }))
  expect(mocks.said).toEqual(["Hi! What can I help you with?"])
})

it("sends what the user says and reads the reply once", async () => {
  await userSays("Hello there")
  expect(onUserSpeech).toHaveBeenCalledWith("Hello there", false, [])
  mocks.said = []
  call.update(chat(null, { busy: true }))
  call.update(chat("Hi. How", { busy: true }))
  call.update(chat("Hi. How are you?"))
  call.update(chat("Hi. How are you?"))
  expect(mocks.said).toEqual(["Hi.", "How are you?"])
  expect(call.getState().status).toBe("speaking")
})

it("stops for an interruption and never reads the rest", async () => {
  await userSays("Tell me a story")
  call.update(chat("Once upon a time. There", { busy: true }))
  mocks.said = []
  await userSays("Stop")
  expect(mocks.speaker.speaking).toBe(false)
  expect(onUserSpeech).toHaveBeenLastCalledWith("Stop", false, [])
  // The rest arrives before the reply has really stopped
  call.update(chat("Once upon a time. There was a dragon. It"))
  expect(mocks.said).toEqual([])
  call.update(chat("Okay.", { id: "2" }))
  expect(mocks.said).toEqual(["Okay."])
})

it("carries on after a cough", async () => {
  await userSays("Tell me a story")
  call.update(chat("Once upon a time. There", { busy: true }))
  onUserSpeech.mockClear()
  mocks.vad.onSpeechRealStart()
  expect(mocks.speaker.paused).toBe(true)
  await userSays("Uh.")
  expect(mocks.speaker).toMatchObject({ paused: false, speaking: true })
  expect(onUserSpeech).not.toHaveBeenCalled()
})

it("joins what the user says after a short pause, unless they heard an answer", async () => {
  await userSays("I want to know how tall")
  mocks.vad.onSpeechRealStart()
  // The answer to the first half arrives while they are talking
  call.update(chat("How tall what is?"))
  await userSays("the tower is")
  expect(onUserSpeech).toHaveBeenLastCalledWith("the tower is", true, [])
  call.update(chat("It is tall.", { id: "2" }))
  await userSays("Thanks")
  expect(onUserSpeech).toHaveBeenLastCalledWith("Thanks", false, [])
})

it("asks for approval once and doesn't take a spoken yes", async () => {
  await userSays("Add a sphere")
  mocks.said = []
  onUserSpeech.mockClear()
  call.update(chat("", { needsApproval: true }))
  call.update(chat("", { needsApproval: true }))
  expect(mocks.said).toHaveLength(1)
  expect(mocks.said[0]).toContain("check the screen")
  await userSays("Yes")
  expect(onUserSpeech).not.toHaveBeenCalled()
  // The reply goes on in the same message after the click
  call.update(chat("Done."))
  expect(mocks.said.at(-1)).toBe("Done.")
})

it("says something when a reply takes long", async () => {
  await userSays("Hello")
  mocks.said = []
  call.update(chat(null, { busy: true }))
  vi.advanceTimersByTime(3000)
  expect(mocks.said).toEqual([])
  vi.advanceTimersByTime(1000)
  expect(mocks.said).toEqual(["One moment."])
})

it("doesn't talk past an approval that came up while the user was speaking", async () => {
  await userSays("Add a sphere")
  onUserSpeech.mockClear()
  mocks.vad.onSpeechRealStart()
  call.update(chat("", { needsApproval: true }))
  heard = "Make it red"
  await mocks.vad.onSpeechEnd(new Float32Array(160))
  expect(onUserSpeech).not.toHaveBeenCalled()
  expect(mocks.speaker).toMatchObject({ paused: false, speaking: true })
})

it("lets the user hear a new voice, but doesn't talk over a reply", async () => {
  mocks.speaker.speaking = false
  mocks.said = []
  call.setVoice("other")
  expect(mocks.said).toHaveLength(1)
  call.setVoice("another")
  expect(mocks.said).toHaveLength(1)
})

it("sends the start, middle and end of what the camera saw while the user talked", async () => {
  await call.setCamera(true)
  mocks.vad.onSpeechRealStart()
  vi.advanceTimersByTime(4000)
  heard = "What is this?"
  await mocks.vad.onSpeechEnd(new Float32Array(160))
  expect(onUserSpeech).toHaveBeenLastCalledWith("What is this?", false, [
    "512:1",
    "512:3",
    "768:6",
  ])
  // Nothing is taken while nobody talks
  vi.advanceTimersByTime(5000)
  expect(mocks.camera.taken).toBe(6)
})

it("sends no pictures when the camera is turned off while the user talks", async () => {
  await call.setCamera(true)
  mocks.vad.onSpeechRealStart()
  await call.setCamera(false)
  heard = "Never mind"
  await mocks.vad.onSpeechEnd(new Float32Array(160))
  expect(onUserSpeech).toHaveBeenLastCalledWith("Never mind", false, [])
})

it("releases the camera when switching, when it is lost and when the call ends", async () => {
  await call.setCamera(true)
  await call.switchCamera()
  expect(mocks.camera.open).toBe(1)
  mocks.camera.lost()
  expect(call.getState().camera).toBeNull()
  mocks.camera.open = 0
  await call.setCamera(true)
  call.end()
  expect(mocks.camera.open).toBe(0)
})

it("keeps the call going when the camera is not allowed", async () => {
  mocks.camera.error = new DOMException("", "NotAllowedError")
  await call.setCamera(true)
  expect(call.getState()).toMatchObject({ camera: null, status: "speaking" })
  expect(call.getState().error).toContain("Allow this site to use your camera")
})
