import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { ConnectionForm } from "@/components/connection-form"
import { ConnectionList } from "@/components/connection-list"
import type { Connection, Provider } from "@/lib/llm"
import { serverGet } from "@/lib/server-api"

export const metadata: Metadata = { title: "Models" }

export default async function ModelsPage() {
  const [connections, providers] = await Promise.all([
    serverGet<{ connections: Connection[] }>("/api/llm/connections"),
    serverGet<{ providers: Provider[] }>("/api/llm/providers"),
  ])
  if (!connections || !providers) redirect("/sign-in")

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-xl font-medium">Models</h1>
      {connections.connections.length > 0 && (
        <ConnectionList connections={connections.connections} />
      )}
      <ConnectionForm providers={providers.providers} />
    </div>
  )
}
