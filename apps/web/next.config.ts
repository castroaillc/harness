import { hostname, networkInterfaces } from "node:os"
import { fileURLToPath } from "node:url"
import type { NextConfig } from "next"

import { API_URL } from "./lib/api-url"

// The names this machine has on the network
const networkHosts = [
  ...Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal)
    .map(({ address }) => address),
  hostname().toLowerCase(),
]

const nextConfig: NextConfig = {
  // Lets other devices use the dev server through "pnpm share"
  allowedDevOrigins: networkHosts,
  // For the Docker image: a server with only the files it needs
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  transpilePackages: ["@workspace/ui"],
  // Signing in and the microphone need HTTPS on other devices, so send them to "pnpm share"
  redirects() {
    if (process.env.NODE_ENV !== "development") return []
    return networkHosts.map((host) => ({
      source: "/:path*",
      has: [{ type: "header", key: "host", value: `${host}:3000` }],
      destination: `https://${host}:3443/:path*`,
      permanent: false,
    }))
  },
  // Serve the API from the web app's own origin, so auth cookies work without CORS
  rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }]
  },
}

export default nextConfig
