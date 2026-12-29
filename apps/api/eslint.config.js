import { config } from "@workspace/eslint-config/base"

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...config,
  // The shared parser doesn't track TypeScript types, so these report false positives
  {
    files: ["**/*.ts"],
    rules: { "no-undef": "off", "no-unused-vars": "off" },
  },
]
