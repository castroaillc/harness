import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"

import { Button } from "@workspace/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@workspace/ui/components/empty"

import { Chat } from "@/components/chat"
import type { Connection, ToolServer } from "@/lib/llm"
import { serverGet } from "@/lib/server-api"

export const metadata: Metadata = { title: "Chat" }

export default async function ChatPage() {
  const [body, tools] = await Promise.all([
    serverGet<{ connections: Connection[] }>("/api/llm/connections"),
    serverGet<{ toolServers: ToolServer[] }>("/api/llm/tool-servers"),
  ])
  if (!body || !tools) redirect("/sign-in")

  if (body.connections.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>Connect a model to start</EmptyTitle>
          <EmptyDescription>
            Use a model on your own machine, or a cloud provider with an API
            key.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href="/models" />}>
            Connect a model
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  return <Chat connections={body.connections} toolServers={tools.toolServers} />
}
