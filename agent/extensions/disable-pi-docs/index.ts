/**
 * Removes the built-in docs section from the system prompt when the project
 * settings file has `"disablePiDocs": true`.
 *
 * The docs section is part of the default prompt, not a custom section, so the
 * only way to drop it is to replace the prompt text for the run. A custom
 * section named `docs` replaces the built-in one and is left alone.
 */
import {readFile} from "node:fs/promises"
import {join} from "node:path"

import type {ExtensionAPI} from "@earendil-works/pi-coding-agent"

const PROJECT_SETTINGS_PATH = join(".pi", "settings.json")

/** Pinned to the built-in docs text so a user `docs` section is not matched. */
const DOCS_SECTION = /<docs>\s*Pi documentation \(read only when the user asks[\s\S]*?<\/docs>\n*/

export function stripDocsSection(prompt: string): string {
  if (!DOCS_SECTION.test(prompt)) {
    return prompt
  }
  return prompt.replace(DOCS_SECTION, "").trimEnd()
}

export async function isDocsDisabled(cwd: string): Promise<boolean> {
  try {
    const raw = await readFile(join(cwd, PROJECT_SETTINGS_PATH), "utf8")
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) {
      return false
    }
    return (parsed as Record<string, unknown>).disablePiDocs === true
  }
  catch {
    return false
  }
}

export default function disablePiDocs(pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event, ctx) => {
    if (!ctx.isProjectTrusted()) {
      return
    }
    if (!(await isDocsDisabled(ctx.cwd))) {
      return
    }

    const systemPrompt = stripDocsSection(event.systemPrompt)
    if (systemPrompt === event.systemPrompt) {
      return
    }
    return {systemPrompt}
  })
}
