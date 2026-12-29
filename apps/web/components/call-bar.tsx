"use client"

import * as React from "react"
import { MicIcon, MicOffIcon, PhoneOffIcon } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { cn } from "@workspace/ui/lib/utils"

import { api } from "@/lib/client-api"
import type { CallStatus, VoiceCall } from "@/lib/voice/call"

const statusText: Record<CallStatus, string> = {
  connecting: "Connecting…",
  listening: "Listening",
  hearing: "Listening to you…",
  thinking: "Thinking…",
  speaking: "Speaking. Talk to interrupt.",
  approval: "Waiting for your okay above",
}

type Voice = { id: string; name: string }

/** Replaces the message box during a voice call. */
export function CallBar({
  call,
  voice,
  onVoiceChange,
  onHangUp,
}: {
  call: VoiceCall
  voice: string
  onVoiceChange: (voice: string) => void
  onHangUp: () => void
}) {
  const { status, muted, error, startedAt } = React.useSyncExternalStore(
    call.subscribe,
    call.getState,
    call.getState
  )
  const [voices, setVoices] = React.useState<Voice[]>([])
  React.useEffect(() => {
    // Without the list, calls still work with the current voice
    api<{ voices: Voice[] }>("GET", "/api/voice/voices")
      .then((body) => setVoices(body.voices))
      .catch(() => {})
  }, [])

  const failed = error !== null && startedAt === null
  const active = status === "hearing" || status === "speaking"
  const text = failed
    ? "Couldn't start the call"
    : muted && status === "listening"
      ? "You're muted"
      : statusText[status]

  return (
    <section
      aria-label="Voice call"
      className="flex flex-wrap items-center gap-3 rounded-3xl border bg-card p-4"
    >
      <span
        aria-hidden
        className="relative flex size-10 shrink-0 items-center justify-center"
      >
        {active && (
          <span
            className={cn(
              "absolute inset-0 rounded-full opacity-30 motion-safe:animate-ping",
              status === "hearing" ? "bg-foreground" : "bg-primary"
            )}
          />
        )}
        <span
          className={cn(
            "size-6 rounded-full transition-colors",
            status === "speaking" && "bg-primary",
            status === "hearing" && "bg-foreground",
            status === "thinking" && "bg-primary/60 motion-safe:animate-pulse",
            !active && status !== "thinking" && "bg-muted-foreground/40"
          )}
        />
      </span>
      <div className="min-w-40 flex-1">
        <p role="status" className="text-sm font-medium">
          {text}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : (
          startedAt !== null && <Timer startedAt={startedAt} />
        )}
      </div>
      {voices.length > 0 && (
        <NativeSelect
          aria-label="Voice"
          size="sm"
          value={voice || voices[0]?.id}
          onChange={(event) => onVoiceChange(event.target.value)}
        >
          {voices.map(({ id, name }) => (
            <NativeSelectOption key={id} value={id}>
              {name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      {!failed && (
        <Button
          variant="outline"
          size="icon-lg"
          aria-label={muted ? "Unmute" : "Mute"}
          aria-pressed={muted}
          disabled={startedAt === null}
          onClick={() => void call.setMuted(!muted)}
        >
          {muted ? <MicOffIcon /> : <MicIcon />}
        </Button>
      )}
      <Button
        variant="destructive"
        size="icon-lg"
        aria-label={failed ? "Close" : "Hang up"}
        onClick={onHangUp}
      >
        <PhoneOffIcon />
      </Button>
    </section>
  )
}

function Timer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = React.useState(startedAt)
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000))
  const padded = String(seconds % 60).padStart(2, "0")
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      {Math.floor(seconds / 60)}:{padded}
    </p>
  )
}
