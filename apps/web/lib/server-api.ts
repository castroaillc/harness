import "server-only"

import { headers } from "next/headers"

import { API_URL } from "./api-url"

/** GETs an API path as the signed-in user. Returns null when signed out. For server components. */
export async function serverGet<T>(path: string): Promise<T | null> {
  const cookie = (await headers()).get("cookie")
  if (!cookie) return null

  const res = await fetch(`${API_URL}${path}`, {
    headers: { cookie },
    cache: "no-store",
  })
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`)
  return (await res.json()) as T
}
