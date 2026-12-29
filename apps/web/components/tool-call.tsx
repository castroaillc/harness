import type { DynamicToolUIPart, UIMessage } from "ai"
import { WrenchIcon } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@workspace/ui/components/trace"

type ImageContent = { type: "image"; data: string; mimeType: string }
type ToolOutput = {
  isError?: boolean
  content?: (
    { type: "text"; text: string } | ImageContent | { type: "other" }
  )[]
}

const label = (toolName: string) => toolName.replaceAll("_", " ")

/** Shows code as code, and any other input as JSON. */
function formatInput(input: unknown): string {
  const { code, ...rest } = (input ?? {}) as { code?: unknown }
  return typeof code === "string" && Object.keys(rest).length === 0
    ? code
    : JSON.stringify(input, null, 2)
}

function Code({ children }: { children: string }) {
  return (
    <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
      {children}
    </pre>
  )
}

export function ToolCall({
  part,
  onRespond,
}: {
  part: DynamicToolUIPart
  onRespond: (approvalId: string, approved: boolean) => void
}) {
  if (part.state === "approval-requested") {
    return (
      <Card size="sm" className="mx-px">
        <CardHeader>
          <CardTitle>Allow “{label(part.toolName)}”?</CardTitle>
        </CardHeader>
        <CardContent>
          <Code>{formatInput(part.input)}</Code>
        </CardContent>
        <CardFooter className="gap-2">
          <Button size="sm" onClick={() => onRespond(part.approval.id, true)}>
            Run
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onRespond(part.approval.id, false)}
          >
            Don&apos;t run
          </Button>
        </CardFooter>
      </Card>
    )
  }

  const output = part.output as ToolOutput | undefined
  const failed = part.state === "output-error" || output?.isError
  const denied =
    part.state === "output-denied" || part.approval?.approved === false
  const done = part.state === "output-available" || failed || denied
  const content = output?.content ?? []
  const text = content.map((item) => (item.type === "text" ? item.text : ""))

  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={failed ? "error" : done ? undefined : "running"}>
            <TraceIcon>
              <WrenchIcon />
            </TraceIcon>
            <TraceTitle>
              {label(part.toolName)}
              {failed ? " (failed)" : denied ? " (not run)" : ""}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="flex flex-col gap-2">
          <Code>{formatInput(part.input)}</Code>
          {done && !denied && (
            <Code>{part.errorText ?? text.join("\n").trim()}</Code>
          )}
        </TraceCollapsibleContent>
      </TraceCollapsible>
      {content.map((item, index) =>
        item.type === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- it's a data URL
          <img
            key={index}
            src={`data:${item.mimeType};base64,${item.data}`}
            alt={`Result of ${label(part.toolName)}`}
            className="mt-2 max-h-96 rounded-lg border"
          />
        ) : null
      )}
    </Trace>
  )
}

/** Leaves screenshots out of every message but the last, because they fill a model's context quickly. */
export function withoutOldImages<T extends UIMessage>(messages: T[]): T[] {
  return messages.map((message, index) =>
    index === messages.length - 1
      ? message
      : {
          ...message,
          parts: message.parts.map((part) => {
            const output = "output" in part && (part.output as ToolOutput)
            if (!output || !Array.isArray(output.content)) return part
            return {
              ...part,
              output: {
                ...output,
                content: output.content.map((item) =>
                  item.type === "image"
                    ? { type: "text", text: "[old screenshot removed]" }
                    : item
                ),
              },
            }
          }),
        }
  )
}
