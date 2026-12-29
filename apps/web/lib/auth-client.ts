import { createAuthClient } from "better-auth/react"

// No baseURL needed: /api/auth is proxied from this app's own origin
export const authClient = createAuthClient()
