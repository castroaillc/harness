"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Field, FieldGroup, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { Spinner } from "@workspace/ui/components/spinner"

import { ModelField } from "@/components/model-field"
import { api, getErrorMessage } from "@/lib/client-api"
import type { Connection } from "@/lib/llm"

export function ConnectionList({ connections }: { connections: Connection[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {connections.map((connection) => (
        <li key={connection.id}>
          <ConnectionCard connection={connection} />
        </li>
      ))}
    </ul>
  )
}

type Mode = "view" | "model" | "key" | "delete"

function ConnectionCard({ connection }: { connection: Connection }) {
  const router = useRouter()
  const [mode, setMode] = React.useState<Mode>("view")
  const [models, setModels] = React.useState<string[]>([])
  const [model, setModel] = React.useState(connection.model)
  const [apiKey, setApiKey] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, startTransition] = React.useTransition()
  const path = `/api/llm/connections/${connection.id}`

  function run(action: () => Promise<void>) {
    startTransition(async () => {
      setError(null)
      try {
        await action()
      } catch (error) {
        setError(getErrorMessage(error))
      }
    })
  }

  function save(change: { model?: string; apiKey?: string; isDefault?: true }) {
    run(async () => {
      await api("PATCH", path, change)
      close()
      router.refresh()
    })
  }

  function close() {
    setMode("view")
    setApiKey("")
    setError(null)
  }

  function openModels() {
    run(async () => {
      const found = await api<{ models: string[] }>("GET", `${path}/models`)
      setModels(found.models)
      setModel(
        found.models.length === 0 || found.models.includes(connection.model)
          ? connection.model
          : ""
      )
      setMode("model")
    })
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <h2 className="truncate">{connection.name}</h2>
          {connection.isDefault && <Badge variant="secondary">Default</Badge>}
        </CardTitle>
        <CardDescription className="break-all">
          {connection.provider} · {connection.model}
          {connection.baseUrl && ` · ${connection.baseUrl}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {mode === "view" && (
          <div className="flex flex-wrap items-center gap-2">
            {!connection.isDefault && (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => save({ isDefault: true })}
              >
                Make default
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={openModels}
            >
              Change model
            </Button>
            {connection.hasApiKey && (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setMode("key")}
              >
                Replace key
              </Button>
            )}
            <Button
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => setMode("delete")}
            >
              Delete
            </Button>
            {pending && <Spinner />}
          </div>
        )}
        {mode === "model" && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              save({ model })
            }}
          >
            <FieldGroup>
              <ModelField
                id={`model-${connection.id}`}
                models={models}
                value={model}
                onChange={setModel}
              />
              <FormActions pending={pending} label="Save" onCancel={close} />
            </FieldGroup>
          </form>
        )}
        {mode === "key" && (
          <form
            method="post"
            onSubmit={(event) => {
              event.preventDefault()
              save({ apiKey })
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={`key-${connection.id}`}>
                  New API key
                </FieldLabel>
                <Input
                  id={`key-${connection.id}`}
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  required
                />
              </Field>
              <FormActions pending={pending} label="Save" onCancel={close} />
            </FieldGroup>
          </form>
        )}
        {mode === "delete" && (
          <form
            className="flex flex-wrap items-center gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                await api("DELETE", path)
                router.refresh()
              })
            }}
          >
            <p>Delete {connection.name}?</p>
            <FormActions
              pending={pending}
              label="Delete"
              variant="destructive"
              onCancel={close}
            />
          </form>
        )}
      </CardContent>
    </Card>
  )
}

function FormActions({
  pending,
  label,
  variant,
  onCancel,
}: {
  pending: boolean
  label: string
  variant?: "destructive"
  onCancel: () => void
}) {
  return (
    <div className="flex gap-2">
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending && <Spinner data-icon="inline-start" />}
        {label}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={onCancel}
      >
        Cancel
      </Button>
    </div>
  )
}
