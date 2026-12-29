import Link from "next/link"
import { redirect } from "next/navigation"

import { Button } from "@workspace/ui/components/button"

import { SignOutButton } from "@/components/sign-out-button"
import { getCurrentUser } from "@/lib/current-user"

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser()
  if (!user) redirect("/sign-in")

  return (
    <div className="flex h-svh flex-col">
      <header className="flex items-center gap-1 border-b px-4 py-2">
        <nav className="flex gap-1">
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href="/chat" />}
          >
            Chat
          </Button>
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href="/models" />}
          >
            Models
          </Button>
        </nav>
        <span className="ml-auto truncate px-2 text-sm text-muted-foreground max-sm:hidden">
          {user.email}
        </span>
        <div className="flex items-center gap-2 max-sm:ml-auto">
          <SignOutButton />
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  )
}
