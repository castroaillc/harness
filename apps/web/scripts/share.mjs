// Opens the running web app (port 3000) to other devices on this network, over HTTPS.
// Browsers only allow the microphone on HTTPS. The certificate is self-signed, so they show a warning first.
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:https"
import { request } from "node:http"
import { hostname, networkInterfaces } from "node:os"
import { X509Certificate } from "node:crypto"
import { fileURLToPath } from "node:url"

const port = 3443
const target = { host: "localhost", port: 3000 }

const addresses = Object.values(networkInterfaces())
  .flat()
  .filter(({ family, internal }) => family === "IPv4" && !internal)
  .map(({ address }) => address)
const name = hostname().toLowerCase()
const names = name.endsWith(".local") ? [name] : []

const folder = fileURLToPath(new URL("../certificates/", import.meta.url))
const keyFile = `${folder}share-key.pem`
const certFile = `${folder}share.pem`

function isCertificateUsable() {
  if (!existsSync(certFile) || !existsSync(keyFile)) return false
  const cert = new X509Certificate(readFileSync(certFile))
  return (
    new Date(cert.validTo) > new Date() &&
    addresses.every((address) => cert.checkIP(address)) &&
    names.every((name) => cert.checkHost(name))
  )
}

if (!isCertificateUsable()) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const alternatives = [
    ...addresses.map((address) => `IP:${address}`),
    ...names.map((name) => `DNS:${name}`),
    "DNS:localhost",
  ]
  // prettier-ignore
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
    "-subj", "/CN=harness", "-keyout", keyFile, "-out", certFile,
    "-addext", `subjectAltName=${alternatives.join(",")}`,
    "-addext", "extendedKeyUsage=serverAuth",
  ], { stdio: "pipe" })
}

function forward(req) {
  const { url: path, method } = req
  const headers = {
    ...req.headers,
    // Overwritten, so that visitors can't claim another address
    "x-forwarded-for": req.socket.remoteAddress,
    "x-forwarded-proto": "https",
    "x-forwarded-host": req.headers.host,
  }
  return request({ ...target, path, method, headers })
}

const server = createServer(
  { key: readFileSync(keyFile), cert: readFileSync(certFile) },
  (req, res) => {
    const upstream = forward(req)
    upstream.on("response", (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      answer.pipe(res)
      answer.on("error", () => res.destroy())
    })
    upstream.on("error", () => {
      if (res.headersSent) return res.destroy()
      res
        .writeHead(502)
        .end("The web app isn't running. Start it with: pnpm dev")
    })
    // Stops replies and speech that nobody is waiting for anymore
    res.on("close", () => upstream.destroy())
    req.pipe(upstream)
  }
)

// WebSockets, which the dev server uses to reload pages
server.on("upgrade", (req, socket, head) => {
  const upstream = forward(req)
  upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
    const lines = [`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}`]
    for (let i = 0; i < answer.rawHeaders.length; i += 2) {
      lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`)
    }
    socket.write(`${lines.join("\r\n")}\r\n\r\n`)
    if (upstreamHead.length > 0) socket.write(upstreamHead)
    if (head.length > 0) upstreamSocket.write(head)
    upstreamSocket.pipe(socket).pipe(upstreamSocket)
    upstreamSocket.on("error", () => socket.destroy())
    socket.on("close", () => upstreamSocket.destroy())
  })
  upstream.on("response", () => socket.destroy())
  upstream.on("error", () => socket.destroy())
  socket.on("error", () => upstream.destroy())
  upstream.end()
})

server.listen(port, "0.0.0.0", () => {
  const origins = [...addresses, ...names].map(
    (host) => `https://${host}:${port}`
  )
  console.log(`Open on another device:\n  ${origins.join("\n  ")}`)
  console.log(
    `Sign-in needs this in apps/api/.env:\n  BETTER_AUTH_TRUSTED_ORIGINS=${origins.join(",")}`
  )
})
