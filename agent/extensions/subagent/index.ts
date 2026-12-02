/**
 * Subagent Tool - Delegate tasks to specialized agents
 * Based on the pi extension examples.
 *
 * Spawns a separate `pi` process for each subagent invocation,
 * giving it an isolated context window.
 *
 * Supports three modes:
 *   - Single: { agent: "name", task: "..." }
 *   - Parallel: { tasks: [{ agent: "name", task: "..." }, ...] }
 *   - Chain: { chain: [{ agent: "name", task: "... {previous} ..." }, ...] }
 *
 * Uses JSON mode to capture structured output from subagents.
 */
import {spawn} from "node:child_process"
import {createHash, randomUUID} from "node:crypto"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

import type {Message} from "@earendil-works/pi-ai"
import {
  type AgentToolResult,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  type ExtensionAPI,
  formatSize,
  getAgentDir,
  SessionManager,
  truncateHead,
} from "@earendil-works/pi-coding-agent"

import {type AgentConfig, type AgentScope, discoverAgents, formatAgentList} from "./agents.ts"
import {SubagentParams} from "./params.ts"
import {renderSubagentCall, renderSubagentResult} from "./renderer.ts"
import {
  emptyUsage,
  firstNonEmptyText,
  getFinalOutput,
  isFailedResult,
  type SingleResult,
  type SubagentDetails,
} from "./results.ts"

const FULL_BUDGET = {maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES}
const MAX_PARALLEL_TASKS = 8
const MAX_CONCURRENCY = 4
const SUBAGENT_SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const activeSubagentSessions = new Set<string>()

type SubagentSession = {
  id: string,
  dir: string,
  file?: string,
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^\w.-]+/g, "_")
}

function writeTempFile(dirPrefix: string, fileName: string, content: string): {dir: string, filePath: string} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), dirPrefix))
  const filePath = path.join(tmpDir, fileName)
  fs.writeFileSync(filePath, content, {encoding: "utf-8", mode: 0o600})
  return {dir: tmpDir, filePath}
}

/** Caps LLM-visible output, spilling the untruncated text to a temp file. */
function capForLLM(text: string, label: string, budget: {maxLines: number, maxBytes: number}): string {
  const truncation = truncateHead(text, budget)
  if (!truncation.truncated) {
    return text
  }

  let fullRef = ""
  try {
    const {filePath} = writeTempFile("pi-subagent-out-", `${sanitizeFileName(label)}.md`, text)
    fullRef = ` Full output saved to: ${filePath}`
  }
  catch {
    /* ignore */
  }
  return (
    `${truncation.content}\n\n[Output truncated: ${truncation.outputLines} of ${truncation.totalLines} lines `
		+ `(${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}).${fullRef}]`
  )
}

async function mapWithConcurrencyLimit<TIn, TOut>(
  items: TIn[],
  concurrency: number,
  fn: (item: TIn, index: number) => Promise<TOut>,
): Promise<TOut[]> {
  if (items.length === 0) {
    return []
  }
  const limit = Math.max(1, Math.min(concurrency, items.length))
  const results: TOut[] = new Array<TOut>(items.length)
  let nextIndex = 0
  const workers = new Array(limit).fill(null).map(async () => {
    for (;;) {
      const current = nextIndex++
      if (current >= items.length) {
        return
      }
      results[current] = await fn(items[current], current)
    }
  })
  await Promise.all(workers)
  return results
}

function writePromptToTempFile(agentName: string, prompt: string): {dir: string, filePath: string} {
  return writeTempFile("pi-subagent-", `prompt-${sanitizeFileName(agentName)}.md`, prompt)
}

/** Build a failed result so one thrown error cannot discard the other agents' output. */
function failedResult(agentName: string, task: string, message: string, step?: number): SingleResult {
  return {
    agent: agentName,
    agentSource: "unknown",
    task,
    exitCode: 1,
    messages: [],
    stderr: message,
    usage: emptyUsage(),
    errorMessage: message,
    step,
  }
}

function buildAgentArgs(agent: AgentConfig, session?: SubagentSession): string[] {
  const args: string[] = ["--mode", "json", "-p"]
  if (session) {
    args.push("--session-dir", session.dir)
    if (session.file) {
      args.push("--session", session.file)
    }
    else {
      args.push("--session-id", session.id)
    }
  }
  else {
    args.push("--no-session")
  }

  if (agent.model) {
    args.push("--model", agent.model)
  }
  if (agent.tools && agent.tools.length > 0) {
    args.push("--tools", agent.tools.join(","))
  }

  return args
}

function recordAssistantUsage(result: SingleResult, msg: Extract<Message, {role: "assistant"}>): void {
  result.usage.turns++
  const usage = msg.usage
  result.usage.input += usage.input || 0
  result.usage.output += usage.output || 0
  result.usage.cacheRead += usage.cacheRead || 0
  result.usage.cacheWrite += usage.cacheWrite || 0
  result.usage.cost += usage.cost.total || 0
  result.usage.contextTokens = usage.totalTokens || 0

  if (!result.model && msg.model) {
    result.model = msg.model
  }
  result.stopReason = msg.stopReason
  if (msg.errorMessage) {
    result.errorMessage = msg.errorMessage
  }
}

function recordAgentOutput(line: string, result: SingleResult, emitUpdate: () => void): void {
  if (!line.trim()) {
    return
  }

  let event: {type?: unknown, message?: unknown}
  try {
    event = JSON.parse(line) as {type?: unknown, message?: unknown}
  }
  catch {
    return
  }

  if (event.type === "message_end" && event.message) {
    const msg = event.message as Message
    result.messages.push(msg)

    if (msg.role === "assistant") {
      recordAssistantUsage(result, msg)
    }
    emitUpdate()
  }

  if (event.type === "tool_result_end" && event.message) {
    result.messages.push(event.message as Message)
    emitUpdate()
  }
}

function runAgentProcess(
  args: string[],
  cwd: string,
  result: SingleResult,
  emitUpdate: () => void,
  runState: {aborted: boolean},
  signal?: AbortSignal,
): Promise<number> {
  return new Promise<number>((resolve) => {
    const proc = spawn("pi", args, {cwd, shell: false, stdio: ["ignore", "pipe", "pipe"]})
    let buffer = ""

    proc.stdout.on("data", (data: Buffer) => {
      buffer += data.toString()
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        recordAgentOutput(line, result, emitUpdate)
      }
    })

    proc.stderr.on("data", (data: Buffer) => {
      result.stderr += data.toString()
    })

    proc.on("close", (code) => {
      if (buffer.trim()) {
        recordAgentOutput(buffer, result, emitUpdate)
      }
      resolve(code ?? 0)
    })

    proc.on("error", () => {
      resolve(1)
    })

    if (signal) {
      const killProc = () => {
        runState.aborted = true
        proc.kill("SIGTERM")
        setTimeout(() => {
          if (!proc.killed) {
            proc.kill("SIGKILL")
          }
        }, 5000)
      }
      if (signal.aborted) {
        killProc()
      }
      else {
        signal.addEventListener("abort", killProc, {once: true})
      }
    }
  })
}

function removeTempPrompt(tmpPrompt: ReturnType<typeof writePromptToTempFile> | undefined): void {
  if (!tmpPrompt) {
    return
  }

  try {
    fs.unlinkSync(tmpPrompt.filePath)
  }
  catch {
    /* Ignore cleanup failures so they do not mask the run result. */
  }
  try {
    fs.rmdirSync(tmpPrompt.dir)
  }
  catch {
    /* Ignore cleanup failures so they do not mask the run result. */
  }
}

type OnUpdateCallback = (partial: AgentToolResult<SubagentDetails>) => void

async function runSingleAgent(
  defaultCwd: string,
  agents: AgentConfig[],
  agentName: string,
  task: string,
  cwd: string | undefined,
  step: number | undefined,
  signal: AbortSignal | undefined,
  onUpdate: OnUpdateCallback | undefined,
  makeDetails: (results: SingleResult[]) => SubagentDetails,
  session?: SubagentSession,
): Promise<SingleResult> {
  const agent = agents.find((a) => a.name === agentName)

  if (!agent) {
    const available = agents.map((a) => `"${a.name}"`).join(", ") || "none"
    return {
      agent: agentName,
      agentSource: "unknown",
      task,
      exitCode: 1,
      messages: [],
      stderr: `Unknown agent: "${agentName}". Available agents: ${available}.`,
      usage: emptyUsage(),
      step,
    }
  }

  const args = buildAgentArgs(agent, session)
  let tmpPrompt: ReturnType<typeof writePromptToTempFile> | undefined

  const currentResult: SingleResult = {
    agent: agentName,
    agentSource: agent.source,
    task,
    exitCode: 0,
    messages: [],
    stderr: "",
    usage: emptyUsage(),
    model: agent.model,
    step,
  }

  const emitUpdate = () => {
    if (onUpdate) {
      onUpdate({
        content: [{type: "text", text: getFinalOutput(currentResult.messages) || "(running...)"}],
        details: makeDetails([currentResult]),
      })
    }
  }

  try {
    if (agent.systemPrompt.trim()) {
      try {
        tmpPrompt = writePromptToTempFile(agent.name, agent.systemPrompt)
        args.push("--append-system-prompt", tmpPrompt.filePath)
      }
      catch (error) {
        currentResult.exitCode = 1
        currentResult.errorMessage =
          `Failed to write system prompt to temp file: ${error instanceof Error ? error.message : String(error)}`
        return currentResult
      }
    }

    args.push(session?.file ? `Follow-up: ${task}` : `Task: ${task}`)
    const runState = {aborted: false}

    currentResult.exitCode = await runAgentProcess(args, cwd ?? defaultCwd, currentResult, emitUpdate, runState, signal)

    if (runState.aborted) {
      // Keep a failure exit code so parallel/chain checks that only look at
      // exitCode do not report an aborted task as completed.
      currentResult.exitCode = 1
      currentResult.stopReason = "aborted"
      currentResult.errorMessage = "Subagent was aborted"
    }

    return currentResult
  }
  finally {
    removeTempPrompt(tmpPrompt)
  }
}

const BASE_SUBAGENT_DESCRIPTION = [
  "Delegate tasks to specialized subagents with isolated context.",
  "Modes: single (agent + task), parallel (tasks array), chain (sequential with {previous} placeholder).",
  "For a user-level agent, set saveSession to start a saved single run."
    + " Resume with the same agent name, the returned sessionId, and a follow-up task.",
  'Default agent scope is "user" (from $PI_CODING_AGENT_DIR/agents or ~/.pi/agent/agents).',
  'To enable project-local agents in .pi/agents, set agentScope: "both" (or "project").',
  `Returns each agent's full final report, capped at ${DEFAULT_MAX_LINES} lines / ${formatSize(DEFAULT_MAX_BYTES)}`,
  "(split evenly across parallel tasks); overflow is spilled to a temp file whose path is included.",
].join(" ")

/** Build the tool description, including every agent the tool can reach and its frontmatter description. */
function buildSubagentDescription(cwd: string): string {
  try {
    const userAgents = discoverAgents(cwd, "user", {metadataOnly: true}).agents
    const parts = [
      `${BASE_SUBAGENT_DESCRIPTION} Available agents: ${formatAgentList(userAgents).replace(/\.$/, "")}.`,
    ]
    const projectAgents = discoverAgents(cwd, "project", {metadataOnly: true}).agents

    if (projectAgents.length > 0) {
      const projectList = formatAgentList(projectAgents).replace(/\.$/, "")
      parts.push(`Project agents (use agentScope "project" or "both"): ${projectList}.`)
    }

    return parts.join(" ")
  }
  catch {
    // Discovery must never prevent the tool from loading.
    return BASE_SUBAGENT_DESCRIPTION
  }
}

export default function subagent(pi: ExtensionAPI) {
  const buildSubagentTool = (cwd: string) => defineTool({
    name: "subagent",
    label: "Subagent",
    description: buildSubagentDescription(cwd),
    parameters: SubagentParams,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const agentScope: AgentScope = params.agentScope ?? "user"
      const discovery = discoverAgents(ctx.cwd, agentScope)
      const agents = discovery.agents
      const confirmProjectAgents = params.confirmProjectAgents ?? true

      const hasChain = (params.chain?.length ?? 0) > 0
      const hasTasks = (params.tasks?.length ?? 0) > 0
      const hasSingle = Boolean(params.agent && params.task)
      const modeCount = Number(hasChain) + Number(hasTasks) + Number(hasSingle)

      const makeDetails =
        (mode: "single" | "parallel" | "chain") =>
          (results: SingleResult[]): SubagentDetails => ({
            mode,
            agentScope,
            projectAgentsDir: discovery.projectAgentsDir,
            results,
          })

      if (modeCount !== 1) {
        const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none"
        return {
          content: [
            {
              type: "text",
              text: `Invalid parameters. Provide exactly one mode.\nAvailable agents: ${available}`,
            },
          ],
          details: makeDetails("single")([]),
        }
      }

      const usesSavedSession = params.saveSession === true || params.sessionId !== undefined
      if (usesSavedSession) {
        if (!hasSingle || agentScope !== "user") {
          throw new Error("Saved sessions are available only for user-level agents in single mode.")
        }
        if (params.sessionId !== undefined && (params.saveSession || !SUBAGENT_SESSION_ID.test(params.sessionId))) {
          throw new Error("To resume, pass a valid subagent session ID without saveSession.")
        }
      }

      if ((agentScope === "project" || agentScope === "both") && confirmProjectAgents && ctx.hasUI) {
        const requestedAgentNames = new Set<string>()
        if (params.chain) {
          for (const step of params.chain) {
            requestedAgentNames.add(step.agent)
          }
        }
        if (params.tasks) {
          for (const t of params.tasks) {
            requestedAgentNames.add(t.agent)
          }
        }
        if (params.agent) {
          requestedAgentNames.add(params.agent)
        }

        const projectAgentsRequested = Array.from(requestedAgentNames)
          .map((name) => agents.find((a) => a.name === name))
          .filter((a): a is AgentConfig => a?.source === "project")

        if (projectAgentsRequested.length > 0) {
          const names = projectAgentsRequested.map((a) => a.name).join(", ")
          const dir = discovery.projectAgentsDir ?? "(unknown)"
          const ok = await ctx.ui.confirm(
            "Run project-local agents?",
            `Agents: ${names}\nSource: ${dir}\n\n`
              + "Project agents are repo-controlled. Only continue for trusted repositories.",
          )
          if (!ok) {
            return {
              content: [{type: "text", text: "Canceled: project-local agents not approved."}],
              details: makeDetails(hasChain ? "chain" : hasTasks ? "parallel" : "single")([]),
            }
          }
        }
      }

      if (params.chain && params.chain.length > 0) {
        const results: SingleResult[] = []
        let previousOutput = ""

        for (let i = 0; i < params.chain.length; i++) {
          const step = params.chain[i]
          const taskWithContext = step.task.replace(/\{previous\}/g, previousOutput)

          // Create update callback that includes all previous results
          const chainUpdate: OnUpdateCallback | undefined = onUpdate
            ? (partial) => {
              // Combine completed results with current streaming result
              const currentResult = partial.details.results.at(0)
              if (currentResult) {
                const allResults = [...results, currentResult]
                onUpdate({
                  content: partial.content,
                  details: makeDetails("chain")(allResults),
                })
              }
            }
            : undefined

          let result: SingleResult
          try {
            result = await runSingleAgent(
              ctx.cwd,
              agents,
              step.agent,
              taskWithContext,
              step.cwd,
              i + 1,
              signal,
              chainUpdate,
              makeDetails("chain"),
            )
          }
          catch (error) {
            result = failedResult(
              step.agent,
              taskWithContext,
              error instanceof Error ? error.message : String(error),
              i + 1,
            )
          }
          results.push(result)

          const isError =
            result.exitCode !== 0 || result.stopReason === "error" || result.stopReason === "aborted"
          if (isError) {
            const errorMsg = firstNonEmptyText(
              result.errorMessage,
              result.stderr,
              getFinalOutput(result.messages),
              "(no output)",
            )
            return {
              content: [{type: "text", text: `Chain stopped at step ${i + 1} (${step.agent}): ${errorMsg}`}],
              details: makeDetails("chain")(results),
              isError: true,
            }
          }
          previousOutput = getFinalOutput(result.messages)
        }
        const last = results[results.length - 1]
        return {
          content: [
            {
              type: "text",
              text: capForLLM(getFinalOutput(last.messages) || "(no output)", last.agent, FULL_BUDGET),
            },
          ],
          details: makeDetails("chain")(results),
        }
      }

      if (params.tasks && params.tasks.length > 0) {
        if (params.tasks.length > MAX_PARALLEL_TASKS) {
          return {
            content: [
              {
                type: "text",
                text: `Too many parallel tasks (${params.tasks.length}). Max is ${MAX_PARALLEL_TASKS}.`,
              },
            ],
            details: makeDetails("parallel")([]),
          }
        }

        // Track all results for streaming updates
        const allResults: SingleResult[] = new Array<SingleResult>(params.tasks.length)

        // Initialize placeholder results
        for (let i = 0; i < params.tasks.length; i++) {
          allResults[i] = {
            agent: params.tasks[i].agent,
            agentSource: "unknown",
            task: params.tasks[i].task,
            exitCode: -1, // -1 = still running
            messages: [],
            stderr: "",
            usage: emptyUsage(),
          }
        }

        const emitParallelUpdate = () => {
          if (onUpdate) {
            const running = allResults.filter((r) => r.exitCode === -1).length
            const done = allResults.filter((r) => r.exitCode !== -1).length
            onUpdate({
              content: [
                {type: "text", text: `Parallel: ${done}/${allResults.length} done, ${running} running...`},
              ],
              details: makeDetails("parallel")([...allResults]),
            })
          }
        }

        const results = await mapWithConcurrencyLimit(params.tasks, MAX_CONCURRENCY, async (t, index) => {
          let result: SingleResult
          try {
            result = await runSingleAgent(
              ctx.cwd,
              agents,
              t.agent,
              t.task,
              t.cwd,
              undefined,
              signal,
              // Per-task update callback
              (partial) => {
                const partialResult = partial.details.results.at(0)
                if (partialResult) {
                  allResults[index] = partialResult
                  emitParallelUpdate()
                }
              },
              makeDetails("parallel"),
            )
          }
          catch (error) {
            // Keep the failure as a result so the other tasks still report.
            result = failedResult(t.agent, t.task, error instanceof Error ? error.message : String(error))
          }
          allResults[index] = result
          emitParallelUpdate()
          return result
        })

        const successCount = results.filter((r) => r.exitCode === 0).length
        // Split the budget so one chatty agent cannot starve its peers.
        const budget = {
          maxLines: Math.max(50, Math.floor(DEFAULT_MAX_LINES / results.length)),
          maxBytes: Math.max(4096, Math.floor(DEFAULT_MAX_BYTES / results.length)),
        }
        const sections = results.map((r, i) => {
          const body = firstNonEmptyText(
            getFinalOutput(r.messages),
            r.errorMessage,
            r.stderr.trim(),
            "(no output)",
          )
          const header = `─── [${r.agent}] ${r.exitCode === 0 ? "completed" : "failed"} ───`
          return `${header}\n${capForLLM(body, `${r.agent}-${i + 1}`, budget)}`
        })
        return {
          content: [
            {
              type: "text",
              text: `Parallel: ${successCount}/${results.length} succeeded\n\n${sections.join("\n\n")}`,
            },
          ],
          details: makeDetails("parallel")(results),
        }
      }

      if (params.agent && params.task) {
        let session: SubagentSession | undefined
        let cwd = params.cwd
        if (usesSavedSession) {
          const agentKey = createHash("sha256").update(params.agent).digest("hex")
          const sessionsRoot = path.join(getAgentDir(), "sessions")
          let dir = path.join(sessionsRoot, "subagent", agentKey)
          const id = params.sessionId ?? randomUUID()
          if (activeSubagentSessions.has(id)) {
            throw new Error(`Subagent session ${id} is already running.`)
          }
          if (params.sessionId) {
            let file = SessionManager.findById(ctx.cwd, id, dir)
            if (!file && params.agent === "worker") {
              // Only the prototype worker can resume sessions in the old directory.
              dir = path.join(sessionsRoot, "subagent-worker")
              file = SessionManager.findById(ctx.cwd, id, dir)
            }
            if (!file) {
              throw new Error(`Subagent session ${id} not found for agent "${params.agent}".`)
            }
            const savedCwd = SessionManager.open(file, dir).getHeader()?.cwd
            if (!savedCwd) {
              throw new Error(`Subagent session ${id} has no working directory.`)
            }
            if (cwd !== undefined && path.resolve(cwd) !== savedCwd) {
              throw new Error(`Subagent session ${id} must resume in ${savedCwd}.`)
            }
            cwd = savedCwd
            session = {id, dir, file}
          }
          else {
            fs.mkdirSync(dir, {recursive: true, mode: 0o700})
            session = {id, dir}
          }
          activeSubagentSessions.add(id)
        }

        let result: SingleResult
        try {
          result = await runSingleAgent(
            ctx.cwd,
            agents,
            params.agent,
            params.task,
            cwd,
            undefined,
            signal,
            onUpdate,
            makeDetails("single"),
            session,
          )
        }
        finally {
          if (session) {
            activeSubagentSessions.delete(session.id)
          }
        }

        const details = makeDetails("single")([result])
        if (session && SessionManager.findById(ctx.cwd, session.id, session.dir)) {
          details.sessionId = session.id
        }
        const sessionInfo = details.sessionId ? `Subagent session ID: ${details.sessionId}\n\n` : ""
        if (isFailedResult(result)) {
          const errorMsg = firstNonEmptyText(
            result.errorMessage,
            result.stderr,
            getFinalOutput(result.messages),
            "(no output)",
          )
          return {
            content: [{type: "text", text: `${sessionInfo}Agent ${result.stopReason ?? "failed"}: ${errorMsg}`}],
            details,
            isError: true,
          }
        }
        if (session && !details.sessionId) {
          throw new Error(`Subagent session ${session.id} was not saved.`)
        }
        const report = capForLLM(getFinalOutput(result.messages) || "(no output)", result.agent, FULL_BUDGET)
        return {content: [{type: "text", text: sessionInfo + report}], details}
      }

      const available = agents.map((a) => `${a.name} (${a.source})`).join(", ") || "none"
      return {
        content: [{type: "text", text: `Invalid parameters. Available agents: ${available}`}],
        details: makeDetails("single")([]),
      }
    },

    renderCall: renderSubagentCall,
    renderResult: renderSubagentResult,
  })

  let lastDescription: string | undefined
  const applySubagentTool = (cwd: string) => {
    const definition = buildSubagentTool(cwd)

    if (definition.description === lastDescription) {
      return
    }

    lastDescription = definition.description
    pi.registerTool(definition)
  }

  applySubagentTool(process.cwd())
  pi.on("session_start", (_event, ctx) => {
    applySubagentTool(ctx.cwd)
  })
}
