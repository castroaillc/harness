export type Provider = {
  id: string
  name: string
  kind: "local" | "cloud" | "custom"
  apiKey: "required" | "optional" | "none"
  /** Null when the URL can't be changed. */
  defaultBaseUrl: string | null
}

export type ToolServer = { id: string; name: string }

export type Connection = {
  id: string
  name: string
  provider: string
  baseUrl: string | null
  model: string
  isDefault: boolean
  hasApiKey: boolean
}
