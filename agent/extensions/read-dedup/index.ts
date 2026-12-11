/**
 * Repeated read deduplication.
 *
 * When the model reads a file that is unchanged since an earlier read in the
 * same conversation, the new tool result becomes a short notice. The earlier
 * result is still in the model context, so a second copy would only add
 * tokens. This also holds for a partial read of a file whose full text an
 * earlier read already placed in the context. A changed file, a range not
 * covered by an earlier full read, or an earlier result that left the context
 * (compaction) returns the real content. Context files already loaded by pi
 * or on-demand-context can also cover a read while their text stays in context.
 */
import {resolve} from "node:path"

import {
  estimateTokens,
  isReadToolResult,
  type ExtensionAPI,
  type ExtensionContext,
  type SessionEntry,
  type SessionProjection,
} from "@earendil-works/pi-coding-agent"

import type {ContextDetails, ContextFileSnapshot} from "../shared/on-demand-context.ts"

/** Marks a result this extension replaced. */
const NOTICE_PREFIX = "[read-dedup]"

type PriorRead = {
  toolCallId: string,
  path: string,
  offset?: number,
  limit?: number,
  text: string,
}

function numberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  return typeof value === "number" ? value : undefined
}

/** A read with no offset and no limit asks for the whole file. */
export function isFullRead(read: {offset?: number, limit?: number}): boolean {
  return read.offset === undefined && read.limit === undefined
}

/**
 * Trailing continuation footer the read tool appends when a read stops
 * before the end of the file. It is tool metadata, not file content, so the
 * containment check must ignore it.
 */
const CONTINUATION_FOOTER = /\n\n\[[^\]]*Use offset=\d+ to continue\.\]$/

export function stripContinuationFooter(text: string): string {
  return text.replace(CONTINUATION_FOOTER, "")
}

/** Text of a single-text-block result. Images and multi-block results return undefined. */
export function textOf(content: readonly {type: string, text?: string}[]): string | undefined {
  if (content.length !== 1 || content[0].type !== "text") {
    return undefined
  }
  return content[0].text
}

/**
 * Reads on the branch that still carry file content, oldest first.
 * Results this extension replaced are skipped: they hold no content and must
 * not hide the original read from a later comparison.
 */
export function collectPriorReads(entries: SessionEntry[], cwd: string): PriorRead[] {
  const calls = new Map<string, Record<string, unknown>>()
  const reads: PriorRead[] = []

  for (const entry of entries) {
    if (entry.type !== "message") {
      continue
    }
    const message = entry.message

    if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type === "toolCall" && block.name === "read") {
          calls.set(block.id, block.arguments)
        }
      }
      continue
    }

    if (message.role !== "toolResult" || message.toolName !== "read" || message.isError) {
      continue
    }
    const args = calls.get(message.toolCallId)
    if (args === undefined || typeof args.path !== "string") {
      continue
    }
    const text = textOf(message.content)
    if (text === undefined || text.startsWith(NOTICE_PREFIX)) {
      continue
    }

    reads.push({
      toolCallId: message.toolCallId,
      path: resolve(cwd, args.path),
      offset: numberArg(args, "offset"),
      limit: numberArg(args, "limit"),
      text,
    })
  }

  return reads
}

/** Only snapshots whose text remains in the projected context can cover a read. */
export function collectContextSnapshots(
  projection: Pick<SessionProjection, "messages">,
  cwd: string,
): ContextFileSnapshot[] {
  const snapshots: ContextFileSnapshot[] = []
  for (const message of projection.messages) {
    if (message.role !== "custom" || message.customType !== "on-demand-context") {
      continue
    }
    const details = message.details as Partial<ContextDetails> | undefined
    if (!Array.isArray(details?.snapshots)) {
      continue
    }
    const text = typeof message.content === "string" ? message.content : textOf(message.content)
    if (text === undefined) {
      continue
    }
    for (const snapshot of details.snapshots as unknown[]) {
      if (
        snapshot !== null
        && typeof snapshot === "object"
        && "path" in snapshot
        && typeof snapshot.path === "string"
        && "content" in snapshot
        && typeof snapshot.content === "string"
        && snapshot.content !== ""
        && text.includes(snapshot.content)
      ) {
        snapshots.push({path: resolve(cwd, snapshot.path), content: snapshot.content})
      }
    }
  }
  return snapshots
}

export function coversText(earlier: string, text: string, partial: boolean): boolean {
  return earlier === text || (partial && text !== "" && earlier.includes(stripContinuationFooter(text)))
}

/** Tool call IDs that the next model request still sees. */
export function visibleReadIds(messages: readonly {role: string, toolCallId?: string}[]): Set<string> {
  const ids = new Set<string>()
  for (const message of messages) {
    if (message.role === "toolResult" && message.toolCallId !== undefined) {
      ids.add(message.toolCallId)
    }
  }
  return ids
}

export function notice(read: PriorRead): string {
  const range =
    read.offset === undefined && read.limit === undefined
      ? "the whole file"
      : `offset=${read.offset ?? 1}${read.limit === undefined ? "" : `, limit=${read.limit}`}`

  return (
    `${NOTICE_PREFIX} ${read.path} is unchanged since your earlier read of ${range}. `
    + "That content is still in your context, so this result was not repeated."
  )
}

export function savedTokens(entries: SessionEntry[]): number {
  let total = 0
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message.role !== "toolResult" || entry.message.toolName !== "read") {
      continue
    }
    const details = entry.message.details
    if (!details || typeof details !== "object" || !("readDedup" in details)) {
      continue
    }
    const stats = details.readDedup
    if (!stats || typeof stats !== "object" || !("savedTokens" in stats)) {
      continue
    }
    const value = stats.savedTokens
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      total += value
    }
  }
  return total
}

export function formatSavings(tokens: number): string {
  const amount = tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`
  return `≈${amount} \udb80\uddab `
}

export default function readDedup(pi: ExtensionAPI): void {
  let systemContextFiles: ContextFileSnapshot[] = []

  function publish(ctx: ExtensionContext, additionalTokens = 0): void {
    if (!ctx.hasUI) {
      return
    }
    const total = savedTokens(ctx.sessionManager.getBranch()) + additionalTokens
    ctx.ui.setStatus("read-dedup", ctx.ui.theme.fg("dim", formatSavings(total)))
  }

  pi.on("session_start", (_event, ctx) => {
    systemContextFiles = []
    publish(ctx)
  })
  pi.on("before_agent_start", (event) => {
    systemContextFiles = event.systemPromptOptions.contextFiles.map((file) => ({
      path: resolve(event.systemPromptOptions.cwd, file.path),
      content: file.content,
    }))
  })
  pi.on("session_tree", (_event, ctx) => {
    publish(ctx)
  })
  pi.on("session_shutdown", (_event, ctx) => {
    ctx.ui.setStatus("read-dedup", undefined)
  })

  pi.on("tool_result", (event, ctx) => {
    if (!isReadToolResult(event) || event.isError) {
      return
    }

    const text = textOf(event.content)
    if (text === undefined) {
      return
    }

    const rawPath = event.input.path
    if (typeof rawPath !== "string") {
      return
    }

    const cwd = ctx.sessionManager.getCwd()
    const path = resolve(cwd, rawPath)
    const projection = ctx.sessionManager.buildSessionProjection()
    const visible = visibleReadIds(projection.messages)
    const partial = numberArg(event.input, "offset") !== undefined || numberArg(event.input, "limit") !== undefined
    const prior = collectPriorReads(ctx.sessionManager.getBranch(), cwd).find(
      (read) =>
        read.toolCallId !== event.toolCallId
        && read.path === path
        && visible.has(read.toolCallId)
        && coversText(read.text, text, partial && isFullRead(read)),
    )
    const context = prior === undefined
      ? collectContextSnapshots(projection, cwd).find(
        (snapshot) => snapshot.path === path && coversText(snapshot.content, text, partial),
      )
      : undefined

    const systemContext = prior === undefined && context === undefined
      ? systemContextFiles.find(
        (snapshot) => snapshot.path === path
          && snapshot.content !== ""
          && coversText(snapshot.content, text, partial)
          && ctx.getSystemPrompt().includes(snapshot.content),
      )
      : undefined

    if (prior === undefined && context === undefined && systemContext === undefined) {
      return
    }

    const source = context !== undefined ? "by on-demand-context" : "in pi's system prompt"
    const content = [{
      type: "text" as const,
      text: prior !== undefined
        ? notice(prior)
        : `${NOTICE_PREFIX} ${path} was already loaded as context ${source}. `
          + "That content is still in your context, so this result was not repeated.",
    }]
    const original = {
      role: "toolResult" as const,
      toolCallId: event.toolCallId,
      toolName: "read",
      content: event.content,
      isError: false,
      timestamp: 0,
    }
    const savings = Math.max(0, estimateTokens(original) - estimateTokens({...original, content}))
    publish(ctx, savings)

    return {
      content,
      details: {readDedup: {savedTokens: savings}},
    }
  })
}
