"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { Button } from "@workspace/ui/components/button"
import { Spinner } from "@workspace/ui/components/spinner"

import { authClient } from "@/lib/auth-client"

export function SignOutButton() {
  const router = useRouter()
  const [failed, setFailed] = React.useState(false)
  const [pending, startTransition] = React.useTransition()

  function handleClick() {
    startTransition(async () => {
      setFailed(false)
      try {
        const { error } = await authClient.signOut()
        if (error) setFailed(true)
        else router.refresh()
      } catch {
        setFailed(true)
      }
    })
  }

  return (
    <>
      <Button variant="outline" disabled={pending} onClick={handleClick}>
        {pending && <Spinner data-icon="inline-start" />}
        Sign out
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t sign out. Please try again.
        </p>
      )}
    </>
  )
}
