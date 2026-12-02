import createConfig from "@miskamyasa/eslint-config"

/**
 * Lint root is this folder only. Machine-local state files live in `agent/` and
 * stay outside the scope.
 *
 * This file is `.mjs` on purpose: pi auto-loads `agent/extensions/*.ts` and
 * `*.js` as extensions, so a TypeScript config here would break pi startup.
 *
 * The React configs are off on purpose: this package has no React code. JSONC
 * stays on so each extension's `config.json` is linted too.
 *
 * Every extension entry file must default-export its setup function, so the
 * default-export ban is disabled for the per-extension `index.ts` entry files.
 */
export default createConfig(
  {
    tsconfigRootDir: import.meta.dirname,
    ignores: ["eslint.config.mjs"],
    react: false,
    jsonc: true,
  },
  {
    files: ["*/index.ts"],
    rules: {"import-x/no-default-export": "off"},
  },
)
