import type {Message} from "@earendil-works/pi-ai"

import type {AgentConfig, AgentScope} from "./agents.ts"

export type UsageStats = {
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
  cost: number,
  contextTokens: number,
  turns: number,
}

export type SingleResult = {
  agent: string,
  agentSource: AgentConfig["source"] | "unknown",
  task: string,
  exitCode: number,
  messages: Message[],
  stderr: string,
  usage: UsageStats,
  model?: string,
  stopReason?: string,
  errorMessage?: string,
  step?: number,
}

export type SubagentDetails = {
  mode: "single" | "parallel" | "chain",
  agentScope: AgentScope,
  projectAgentsDir: string | null,
  results: SingleResult[],
  sessionId?: string,
}

/** First non-empty value, or `""` when every value is empty. */
export function firstNonEmptyText(...values: (string | undefined)[]): string {
  return values.find((value) => value !== undefined && value !== "") ?? ""
}

export function getFinalOutput(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role !== "assistant") {
      continue
    }
    // Providers may split the final answer across several text parts; keep them all.
    const texts = msg.content.filter((part) => part.type === "text").map((part) => part.text)
    if (texts.length > 0) {
      return texts.join("\n\n")
    }
  }
  return ""
}

/** A result is failed when it exited non-zero or stopped with an error. */
export function isFailedResult(result: {exitCode: number, stopReason?: string}): boolean {
  return result.exitCode !== 0 || result.stopReason === "error" || result.stopReason === "aborted"
}

export function emptyUsage(): UsageStats {
  return {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0}
}
