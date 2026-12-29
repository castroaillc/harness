import "server-only"

import { cache } from "react"

import { serverGet } from "./server-api"

export type CurrentUser = {
  id: string
  name: string
  email: string
}

/** Returns the signed-in user, or null. For server components; runs once per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const body = await serverGet<{ user: CurrentUser }>("/api/me")
  return body?.user ?? null
})
