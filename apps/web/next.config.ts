import type { NextConfig } from "next"

import { API_URL } from "./lib/api-url"

const nextConfig: NextConfig = {
  transpilePackages: ["@workspace/ui"],
  // Serve the API from the web app's own origin, so auth cookies work without CORS
  rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }]
  },
}

export default nextConfig
