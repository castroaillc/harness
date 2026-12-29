const fallbackError = "Something went wrong. Please try again."

type ErrorBody = {
  error?: {
    message?: string
    details?: { fieldErrors?: Record<string, string[]> }
  }
}

/** Reads the message from an API error response, preferring what was wrong with a field. */
export function parseApiError(text: string): string {
  try {
    const { error } = JSON.parse(text) as ErrorBody
    const fieldError = Object.values(error?.details?.fieldErrors ?? {})[0]?.[0]
    return fieldError ?? error?.message ?? fallbackError
  } catch {
    return fallbackError
  }
}

/** Calls the API from the browser. Throws an Error with a message that can be shown. */
export async function api<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown
): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    })
  } catch {
    throw new Error("Couldn't reach the server. Check your connection.")
  }
  const text = await res.text()
  if (!res.ok) throw new Error(parseApiError(text))
  return (text ? JSON.parse(text) : undefined) as T
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : fallbackError
}
