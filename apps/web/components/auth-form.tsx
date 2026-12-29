"use client"

import * as React from "react"
import Link from "next/link"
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
import { Spinner } from "@workspace/ui/components/spinner"

import { authClient } from "@/lib/auth-client"

const copy = {
  "sign-in": {
    title: "Sign in",
    description: "Enter your email and password.",
    submit: "Sign in",
    switchText: "Don't have an account?",
    switchLink: "Sign up",
    switchHref: "/sign-up",
  },
  "sign-up": {
    title: "Create an account",
    description: "Enter your details to get started.",
    submit: "Create account",
    switchText: "Already have an account?",
    switchLink: "Sign in",
    switchHref: "/sign-in",
  },
}

const fallbackError = "Something went wrong. Please try again."

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter()
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const isSignUp = mode === "sign-up"
  const text = copy[mode]

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get("email"))
    const password = String(form.get("password"))

    setError(null)
    setPending(true)
    try {
      const result = isSignUp
        ? await authClient.signUp.email({
            name: String(form.get("name")).trim(),
            email,
            password,
          })
        : await authClient.signIn.email({ email, password })

      if (result.error) {
        setError(result.error.message || fallbackError)
        setPending(false)
        return
      }
    } catch {
      setError(fallbackError)
      setPending(false)
      return
    }

    // Stay pending until the next page replaces this form
    router.replace("/")
    router.refresh()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1>{text.title}</h1>
        </CardTitle>
        <CardDescription>{text.description}</CardDescription>
      </CardHeader>
      <CardContent>
        {/* method="post" keeps the password out of the URL if submitted before JavaScript loads */}
        <form method="post" onSubmit={handleSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {isSignUp && (
              <Field>
                <FieldLabel htmlFor="name">Name</FieldLabel>
                <Input
                  id="name"
                  name="name"
                  autoComplete="name"
                  maxLength={100}
                  pattern=".*\S.*"
                  title="Enter your name"
                  required
                />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={isSignUp ? "new-password" : "current-password"}
                minLength={isSignUp ? 8 : undefined}
                maxLength={128}
                aria-describedby={isSignUp ? "password-hint" : undefined}
                required
              />
              {isSignUp && (
                <FieldDescription id="password-hint">
                  Use at least 8 characters.
                </FieldDescription>
              )}
            </Field>
            <Field>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner data-icon="inline-start" />}
                {text.submit}
              </Button>
              <FieldDescription className="text-center">
                {text.switchText}{" "}
                <Link href={text.switchHref}>{text.switchLink}</Link>
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
