import type {ExtensionAPI, ToolRenderers} from "@earendil-works/pi-coding-agent"

import {loadEditRenderer, wrapBashRenderer} from "./renderer.ts"
import {compareSnapshots, repositoryRoot, takeSnapshot, type Snapshot} from "./snapshot.ts"

type Pending = {
  snapshot?: Snapshot,
  notice?: string,
}

export default function bashDiff(pi: ExtensionAPI): void {
  const pending = new Map<string, Pending>()

  let editRenderer: ToolRenderers["renderResult"]
  pi.on("session_start", () => {
    editRenderer = loadEditRenderer()
  })
  pi.on("before_agent_start", () => {
    editRenderer ??= loadEditRenderer()
  })
  pi.registerToolRenderer((name, next) => name === "bash"
    ? wrapBashRenderer(next(), () => editRenderer)
    : next())

  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "bash") {
      return
    }

    try {
      const root = await repositoryRoot(ctx.cwd, ctx.signal)
      if (root) {
        pending.set(event.toolCallId, {snapshot: await takeSnapshot(root, ctx.signal)})
      }
    }
    catch {
      // Display failures must not block or change the user's shell command.
      pending.set(event.toolCallId, {notice: "Bash diff unavailable: could not capture the initial files."})
    }
  })

  pi.on("tool_result", async (event) => {
    if (event.toolName !== "bash") {
      return
    }

    const entry = pending.get(event.toolCallId)
    pending.delete(event.toolCallId)
    if (!entry) {
      return
    }

    let diff
    try {
      const snapshot = entry.snapshot
      // Use a separate bounded scan after cancellation to retain changes made before the abort.
      diff = snapshot
        ? compareSnapshots(snapshot, await takeSnapshot(snapshot.root, AbortSignal.timeout(10_000), snapshot))
        : {files: [], notices: entry.notice ? [entry.notice] : []}
    }
    catch {
      diff = {files: [], notices: ["Bash diff unavailable: could not capture the final files."]}
    }
    if (!diff.files.length && !diff.notices.length) {
      return
    }

    const details = event.details && typeof event.details === "object"
      ? event.details
      : {}
    return {details: {...details, bashDiff: diff}}
  })

  pi.on("tool_execution_end", (event) => {
    pending.delete(event.toolCallId)
  })
  pi.on("session_shutdown", () => {
    pending.clear()
    editRenderer = undefined
  })
}
