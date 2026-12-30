"use client"

import * as React from "react"
import { useChat } from "@ai-sdk/react"
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  generateId,
  type UIMessage,
} from "ai"
import { ArrowUpIcon, BrainIcon, PhoneIcon, SquareIcon } from "lucide-react"

import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Bubble, BubbleContent } from "@workspace/ui/components/bubble"
import { Button } from "@workspace/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@workspace/ui/components/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@workspace/ui/components/input-group"
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@workspace/ui/components/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@workspace/ui/components/message-scroller"
import {
  NativeSelect,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { Spinner } from "@workspace/ui/components/spinner"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@workspace/ui/components/trace"

import { CallBar } from "@/components/call-bar"
import { Markdown } from "@/components/markdown"
import { ToolCall, withoutOldImages } from "@/components/tool-call"
import { parseApiError } from "@/lib/client-api"
import type { Connection, ToolServer } from "@/lib/llm"
import { VoiceCall, type ChatSnapshot } from "@/lib/voice/call"

type ChatMessage = UIMessage<{ model?: string; finishReason?: string }>

const transport = new DefaultChatTransport<ChatMessage>({
  api: "/api/llm/chat",
  prepareSendMessagesRequest: ({ messages, body }) => ({
    body: { ...body, messages: withoutOldPictures(withoutOldImages(messages)) },
  }),
})

type Picture = Extract<ChatMessage["parts"][number], { type: "file" }>

const isPicture = (part: ChatMessage["parts"][number]): part is Picture =>
  part.type === "file"

/** The camera shows the present. Sending what it saw earlier would make every reply slower. */
function withoutOldPictures(messages: ChatMessage[]): ChatMessage[] {
  const latest = messages.filter(({ role }) => role === "user").at(-1)
  return messages.map((message) =>
    message === latest
      ? message
      : { ...message, parts: message.parts.filter((part) => !isPicture(part)) }
  )
}

const finishNotes: Record<string, string> = {
  "tool-calls": "Stopped after many steps. Send “continue” to keep going.",
  length: "The reply was cut off because it reached the length limit.",
  "content-filter": "The provider stopped this reply for safety reasons.",
}

const deniedReason =
  "The user chose not to run this. Don't try it again. Ask what they would like instead."

function getSnapshot(messages: ChatMessage[], busy: boolean): ChatSnapshot {
  const last = messages.at(-1)
  if (last?.role !== "assistant") {
    return { reply: null, busy, needsApproval: false }
  }
  return {
    reply: {
      id: last.id,
      text: last.parts
        .flatMap((part) => (part.type === "text" ? part.text : []))
        .join("\n"),
    },
    busy,
    needsApproval: last.parts.some(
      (part) =>
        part.type === "dynamic-tool" && part.state === "approval-requested"
    ),
  }
}

/** Errors before streaming arrive as a JSON body; later ones are already readable. */
function getChatError(error: Error): string {
  return error.message.startsWith("{")
    ? parseApiError(error.message)
    : error.message
}

export function Chat({
  connections,
  toolServers,
}: {
  connections: Connection[]
  toolServers: ToolServer[]
}) {
  const [connectionId, setConnectionId] = React.useState(
    connections[0]?.id ?? ""
  )
  const [toolServer, setToolServer] = React.useState("")
  // Groups the requests of one conversation in LangSmith
  const [chatId, setChatId] = React.useState(generateId)
  const [draft, setDraft] = React.useState("")
  const formRef = React.useRef<HTMLFormElement>(null)
  const {
    messages,
    sendMessage,
    regenerate,
    setMessages,
    stop,
    status,
    error,
    clearError,
    addToolApprovalResponse,
  } = useChat<ChatMessage>({
    transport,
    // Continue once every request in the reply is approved or denied
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  })
  const busy = status === "submitted" || status === "streaming"
  const [call, setCall] = React.useState<VoiceCall | null>(null)
  const [voice, setVoice] = React.useState("")
  const options = {
    body: {
      chatId,
      connectionId,
      toolServer: toolServer || undefined,
      voice: call !== null,
    },
  }

  // A call outlives renders, so it reads the current values from here
  const latest = React.useRef({ messages, busy, options })
  React.useEffect(() => {
    latest.current = { messages, busy, options }
    call?.update(getSnapshot(messages, busy))
  })
  // Hangs up when leaving the page
  React.useEffect(() => () => call?.end(), [call])

  async function sendSpeech(
    text: string,
    continued: boolean,
    pictures: string[]
  ) {
    await stop()
    // The stopped reply takes a moment to finish. Give up on it after two seconds.
    for (let i = 0; i < 100 && latest.current.busy; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    clearError()
    let files = pictures.map((url) => ({
      type: "file" as const,
      mediaType: "image/jpeg",
      url,
    }))
    const { messages, options } = latest.current
    const index = messages.map(({ role }) => role).lastIndexOf("user")
    const previous = messages[index]
    const usedTools = messages
      .slice(index + 1)
      .some(({ parts }) => parts.some(({ type }) => type === "dynamic-tool"))
    if (continued && previous && !usedTools) {
      setMessages(messages.slice(0, index))
      const before = previous.parts.map((part) =>
        part.type === "text" ? part.text : ""
      )
      text = [...before, text].filter(Boolean).join(" ")
      if (files.length === 0) files = previous.parts.filter(isPicture)
    }
    // Resolves when the reply is complete, so don't wait for it
    void sendMessage({ text, files }, options)
  }

  function startCall() {
    // Empty means the default voice
    const voice = localStorage.getItem("voice") ?? ""
    setVoice(voice)
    const newCall = new VoiceCall({
      connectionId,
      voice,
      onUserSpeech: sendSpeech,
    })
    setCall(newCall)
    void newCall.start()
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setDraft("")
    void sendMessage({ text }, options)
  }

  return (
    <MessageScrollerProvider autoScroll>
      <div className="mx-auto flex h-full max-w-3xl flex-col gap-3 p-4">
        <div className="min-h-0 flex-1">
          {messages.length === 0 ? (
            <Empty className="h-full">
              <EmptyHeader>
                <EmptyTitle>What can I help with?</EmptyTitle>
                <EmptyDescription>
                  Chats aren&apos;t saved yet, so reloading starts over.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent aria-busy={busy} className="gap-6 px-2">
                  {messages.map((message) => (
                    <MessageScrollerItem
                      key={message.id}
                      messageId={message.id}
                      scrollAnchor={message.role === "user"}
                    >
                      {message.role === "user" ? (
                        <UserTurn message={message} />
                      ) : (
                        <AssistantTurn
                          message={message}
                          running={busy && message === messages.at(-1)}
                          onRespond={(id, approved) =>
                            void addToolApprovalResponse({
                              id,
                              approved,
                              // The model sees this. Otherwise it often just asks again.
                              reason: approved ? undefined : deniedReason,
                              options,
                            })
                          }
                        />
                      )}
                    </MessageScrollerItem>
                  ))}
                  {status === "submitted" && (
                    <MessageScrollerItem messageId="waiting">
                      <Spinner aria-label="Waiting for a reply" />
                    </MessageScrollerItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          )}
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-3">
              {getChatError(error)}
              <Button
                variant="outline"
                size="sm"
                onClick={() => void regenerate(options)}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {call && (
          <CallBar
            call={call}
            voice={voice}
            onVoiceChange={(voice) => {
              setVoice(voice)
              localStorage.setItem("voice", voice)
              call.setVoice(voice)
            }}
            onHangUp={() => {
              call.end()
              setCall(null)
              void stop()
            }}
          />
        )}
        <form ref={formRef} onSubmit={handleSubmit} hidden={call !== null}>
          <InputGroup>
            <InputGroupTextarea
              aria-label="Message"
              placeholder="Send a message"
              className="max-h-48 p-3"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter also confirms text from an input method, such as Japanese
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  formRef.current?.requestSubmit()
                }
              }}
            />
            <InputGroupAddon align="block-end">
              <NativeSelect
                aria-label="Model"
                size="sm"
                className="max-w-60"
                value={connectionId}
                disabled={busy}
                onChange={(event) => setConnectionId(event.target.value)}
              >
                {connections.map((connection) => (
                  <NativeSelectOption key={connection.id} value={connection.id}>
                    {connection.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {toolServers.length > 0 && (
                <NativeSelect
                  aria-label="Tools"
                  size="sm"
                  value={toolServer}
                  disabled={busy}
                  onChange={(event) => setToolServer(event.target.value)}
                >
                  <NativeSelectOption value="">No tools</NativeSelectOption>
                  {toolServers.map((server) => (
                    <NativeSelectOption key={server.id} value={server.id}>
                      {server.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {messages.length > 0 && !busy && (
                <InputGroupButton
                  size="sm"
                  onClick={() => {
                    setMessages([])
                    setChatId(generateId())
                    clearError()
                  }}
                >
                  New chat
                </InputGroupButton>
              )}
              {!busy && (
                <InputGroupButton
                  size="icon-sm"
                  className="ml-auto"
                  aria-label="Start a voice call"
                  title="Start a voice call"
                  onClick={startCall}
                >
                  <PhoneIcon />
                </InputGroupButton>
              )}
              {busy ? (
                <InputGroupButton
                  size="icon-sm"
                  variant="default"
                  className="ml-auto"
                  aria-label="Stop"
                  onClick={() => void stop()}
                >
                  <SquareIcon />
                </InputGroupButton>
              ) : (
                <InputGroupButton
                  type="submit"
                  size="icon-sm"
                  variant="default"
                  aria-label="Send"
                  disabled={!draft.trim()}
                >
                  <ArrowUpIcon />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </MessageScrollerProvider>
  )
}

function UserTurn({ message }: { message: ChatMessage }) {
  // The last one shows what the user was talking about
  const picture = message.parts.filter(isPicture).at(-1)
  return (
    <Message align="end">
      <MessageContent>
        {picture && (
          // eslint-disable-next-line @next/next/no-img-element -- a data URL has nothing to optimize
          <img
            src={picture.url}
            alt="What your camera showed"
            className="ml-auto max-h-40 rounded-2xl"
          />
        )}
        <Bubble align="end" variant="muted">
          <BubbleContent className="whitespace-pre-wrap">
            {message.parts.map((part) =>
              part.type === "text" ? part.text : ""
            )}
          </BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  )
}

function AssistantTurn({
  message,
  running,
  onRespond,
}: {
  message: ChatMessage
  running: boolean
  onRespond: (approvalId: string, approved: boolean) => void
}) {
  const { model, finishReason } = message.metadata ?? {}
  const waiting = message.parts.some(
    (part) => part.type === "dynamic-tool" && part.state.startsWith("approval-")
  )
  // Until the reply ends, the finish reason is from before the last approval
  const note = !waiting && !running && finishReason && finishNotes[finishReason]

  return (
    <Message>
      <MessageContent>
        {message.parts.map((part, index) => {
          if (part.type === "reasoning" && part.text) {
            const running = part.state === "streaming"
            return (
              <Trace key={index}>
                <TraceCollapsible>
                  <TraceCollapsibleTrigger>
                    <TraceLine status={running ? "running" : undefined}>
                      <TraceIcon>
                        <BrainIcon />
                      </TraceIcon>
                      <TraceTitle>
                        {running ? "Thinking" : "Thought"}
                      </TraceTitle>
                    </TraceLine>
                  </TraceCollapsibleTrigger>
                  <TraceCollapsibleContent className="whitespace-pre-wrap">
                    {part.text}
                  </TraceCollapsibleContent>
                </TraceCollapsible>
              </Trace>
            )
          }
          if (part.type === "dynamic-tool") {
            return (
              <ToolCall
                key={part.toolCallId}
                part={part}
                onRespond={onRespond}
              />
            )
          }
          return part.type === "text" ? (
            <Markdown key={index}>{part.text}</Markdown>
          ) : null
        })}
        {(note || model) && (
          <MessageFooter className="px-0">{note || model}</MessageFooter>
        )}
      </MessageContent>
    </Message>
  )
}
