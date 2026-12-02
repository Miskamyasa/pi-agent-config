import {StringEnum} from "@earendil-works/pi-ai"
import {type Static, Type} from "typebox"

import type {AgentScope} from "./agents.ts"

const TaskItem = Type.Object({
  agent: Type.String({description: "Name of the agent to invoke"}),
  task: Type.String({description: "Task to delegate to the agent"}),
  cwd: Type.Optional(Type.String({description: "Working directory for the agent process"})),
})

const ChainItem = Type.Object({
  agent: Type.String({description: "Name of the agent to invoke"}),
  task: Type.String({description: "Task with optional {previous} placeholder for prior output"}),
  cwd: Type.Optional(Type.String({description: "Working directory for the agent process"})),
})

const AgentScopeSchema = Type.Unsafe<AgentScope>(StringEnum(["user", "project", "both"] as const, {
  description: 'Which agent directories to use. Default: "user". Use "both" to include project-local agents.',
  default: "user",
}))

export const SubagentParams = Type.Object({
  agent: Type.Optional(Type.String({description: "Name of the agent to invoke (for single mode)"})),
  task: Type.Optional(Type.String({description: "Task or follow-up to delegate (for single mode)"})),
  saveSession: Type.Optional(
    Type.Boolean({description: "Start a saved session for a user-level agent in single mode."}),
  ),
  sessionId: Type.Optional(
    Type.String({
      description: "Resume a saved session for the same agent with task as the follow-up. Omit saveSession.",
    }),
  ),
  tasks: Type.Optional(Type.Array(TaskItem, {description: "Array of {agent, task} for parallel execution"})),
  chain: Type.Optional(Type.Array(ChainItem, {description: "Array of {agent, task} for sequential execution"})),
  agentScope: Type.Optional(AgentScopeSchema),
  confirmProjectAgents: Type.Optional(
    Type.Boolean({description: "Prompt before running project-local agents. Default: true.", default: true}),
  ),
  cwd: Type.Optional(Type.String({description: "Working directory for the agent process (single mode)"})),
})

export type SubagentArgs = Static<typeof SubagentParams>
