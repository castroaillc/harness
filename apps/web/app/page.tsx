import Link from "next/link"
import { redirect } from "next/navigation"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

import { getCurrentUser } from "@/lib/current-user"

export default async function Page() {
  if (await getCurrentUser()) redirect("/chat")

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1>Welcome</h1>
          </CardTitle>
          <CardDescription>
            Chat with the model of your choice, local or cloud.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Button nativeButton={false} render={<Link href="/sign-in" />}>
            Sign in
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/sign-up" />}
          >
            Create an account
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
