// The browser loads the voice detection model by URL, so it has to be in public/
import { copyFileSync, mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const vad = dirname(
  createRequire(import.meta.url).resolve("@ricky0123/vad-web")
)
const ort = dirname(
  createRequire(join(vad, "index.js")).resolve("onnxruntime-web/wasm")
)
const target = fileURLToPath(new URL("../public/voice/", import.meta.url))

mkdirSync(target, { recursive: true })
for (const file of ["silero_vad_v5.onnx", "vad.worklet.bundle.min.js"]) {
  copyFileSync(join(vad, file), join(target, file))
}
for (const file of [
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
]) {
  copyFileSync(join(ort, file), join(target, file))
}
