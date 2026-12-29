"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@workspace/ui/components/native-select"
import { Spinner } from "@workspace/ui/components/spinner"

import { ModelField } from "@/components/model-field"
import { api, getErrorMessage } from "@/lib/client-api"
import type { Provider } from "@/lib/llm"

const groups = [
  { kind: "local", label: "On your machine" },
  { kind: "cloud", label: "Cloud" },
  { kind: "custom", label: "Custom" },
]

/** Two steps: reach the provider and list its models, then pick one and save. */
export function ConnectionForm({ providers }: { providers: Provider[] }) {
  const router = useRouter()
  const [providerId, setProviderId] = React.useState(providers[0]?.id ?? "")
  const [baseUrl, setBaseUrl] = React.useState(
    providers[0]?.defaultBaseUrl ?? ""
  )
  const [apiKey, setApiKey] = React.useState("")
  const [models, setModels] = React.useState<string[] | null>(null)
  const [model, setModel] = React.useState("")
  const [name, setName] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const provider = providers.find((item) => item.id === providerId)
  if (!provider) return null

  const settings = {
    provider: provider.id,
    ...(provider.defaultBaseUrl !== null && { baseUrl: baseUrl.trim() }),
    ...(provider.apiKey !== "none" && apiKey.trim() && { apiKey }),
  }

  // Models belong to the settings they were found with, so changing those starts over
  function resetModels() {
    setModels(null)
    setModel("")
    setError(null)
  }

  function chooseProvider(id: string) {
    setProviderId(id)
    setBaseUrl(providers.find((item) => item.id === id)?.defaultBaseUrl ?? "")
    setApiKey("")
    resetModels()
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setPending(true)
    try {
      if (models === null) {
        const found = await api<{ models: string[] }>(
          "POST",
          "/api/llm/models",
          settings
        )
        setModels(found.models)
      } else {
        await api("POST", "/api/llm/connections", {
          name: name.trim() || model,
          model,
          settings,
        })
        setApiKey("")
        setName("")
        resetModels()
        router.refresh()
      }
    } catch (error) {
      setError(getErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Connect a model</h2>
        </CardTitle>
        <CardDescription>
          Run models on your own machine, or use a cloud provider with an API
          key.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" onSubmit={handleSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="provider">Provider</FieldLabel>
              <NativeSelect
                id="provider"
                className="w-full"
                value={providerId}
                disabled={pending}
                onChange={(event) => chooseProvider(event.target.value)}
              >
                {groups.map((group) => {
                  const items = providers.filter(
                    (item) => item.kind === group.kind
                  )
                  return items.length === 0 ? null : (
                    <NativeSelectOptGroup key={group.kind} label={group.label}>
                      {items.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  )
                })}
              </NativeSelect>
            </Field>
            {provider.defaultBaseUrl !== null && (
              <Field>
                <FieldLabel htmlFor="base-url">URL</FieldLabel>
                <Input
                  id="base-url"
                  type="url"
                  placeholder="https://example.com/v1"
                  value={baseUrl}
                  disabled={pending}
                  onChange={(event) => {
                    setBaseUrl(event.target.value)
                    resetModels()
                  }}
                  required
                />
                {provider.kind === "local" && (
                  <FieldDescription>
                    {provider.name} must be running on the same machine as the
                    API server, or at a URL it can reach.
                  </FieldDescription>
                )}
              </Field>
            )}
            {provider.apiKey !== "none" && (
              <Field>
                <FieldLabel htmlFor="api-key">
                  API key{provider.apiKey === "optional" && " (optional)"}
                </FieldLabel>
                <Input
                  id="api-key"
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  disabled={pending}
                  onChange={(event) => {
                    setApiKey(event.target.value)
                    resetModels()
                  }}
                  required={provider.apiKey === "required"}
                />
                <FieldDescription>
                  Stored encrypted, and never shown again.
                </FieldDescription>
              </Field>
            )}
            {models !== null && (
              <>
                <ModelField
                  id="model"
                  models={models}
                  value={model}
                  onChange={setModel}
                />
                <Field>
                  <FieldLabel htmlFor="connection-name">
                    Name (optional)
                  </FieldLabel>
                  <Input
                    id="connection-name"
                    placeholder={model}
                    maxLength={100}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
              </>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />}
              {models === null ? "Find models" : "Save"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
