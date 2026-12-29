import { nextJsConfig } from "@workspace/eslint-config/next-js"

/** @type {import("eslint").Linter.Config[]} */
export default [
  // Copied from node_modules by scripts/copy-voice-files.mjs
  { ignores: ["public/voice/**"] },
  ...nextJsConfig,
]
