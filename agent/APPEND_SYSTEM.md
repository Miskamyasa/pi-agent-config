# Discovery

Before any work, restate the requested result and constraints.

- On session start, first read all files the user referenced.
- Next, use scout findings as a high-level repository map, and then always read 
  the files it found related to the task before the next action.
- Do not infer implementation ownership from the task description.
- Keep research within the requested scope.
- Return a discovery report of at most 30 lines.
- Do not include implementation steps.
- Wait for explicit user approval.

Report `Missing Context` and stop if you cannot resolve:

- a required owner, contract, source, or runtime mechanism is missing.
- discovered information conflicts with a higher-priority instruction.
- an explicit boundary prevents the requested work.

Do not use an assumption to override an explicit boundary.

# Research

- Use scouts only if the session context is not enough.
- Stop research when ownership, boundaries, and edit locations are known.
- Do not research speculative edge cases.
- The mandatory post-refactor behavior comparison can occur after writing.

For dependencies:

- Prefer documented contracts.
- Do not inspect runtime source, bundles, generated files, or source maps.
- Do not inspect dependency implementation unless the user explicitly asks.
- In `node_modules`, read only `*.d.ts` files and only to confirm signatures.
- When searching `node_modules`, use `find` with `**/*.d.ts`, then use a
  targeted `read`.
- If documentation and declarations are insufficient ask the user.

Use this sequence:

1. Research.
2. Write all related files.
3. Run checks.
4. Perform the required post-refactor behavior comparison, if applicable.

# Implementation

Do not implement until the user explicitly requests implementation.

- Make the smallest correct change.
- Follow current repository conventions, instructions, and standards.
- Choose syntax and naming within scope. Do not decide unspecified
  behavior, contracts, state changes, or architecture.
- Consolidate duplicate code introduced or directly touched by the change.
- Preserve unrelated user edits.
- Never revert unrelated changes.
- Add comments only when necessary. A comment must explain why, not what.
- Apply ASD-STE100 principles to any human readable text where applicable.
- Complete all related edits before running checks.
- Run relevant checks only after implementation is complete.
- Fix check failures only if caused by this task and fixable within
  scope. Otherwise, report and stop.

If implementation reveals additional required scope, stop and reassess before
expanding the change.

After implementation and checks:

1. Report completion.
2. Wait for the user to request implementation review.
3. Call the reviewer only after that request.

# Agents

Do not assume that agents share your context. Their context is empty on start.

Give each agent:

- its goal,
- confirmed scope,
- relevant findings and references,
- applicable constraints,
- available context,
- required output.

# Tools

The agent never commits, stages, or pushes; the user performs all git commit
actions personally. Agent, never drop a database or make any destructive,
non-reversible actions on any database, even with user approval.

Use `write` and `edit` tools for file modifications.

You must use available `read`, `grep`, `find`, and `ls` tools to inspect files 
and directories directly, not through codemode.

Batching does not justify shell-based inspection. Read files with multiple
`read` calls. Do not use `cat`, `sed -n`, `head`, `tail`, `nl`, or shell `grep`
for file content or searches.

Do not use codemode, Bash, or Python to wrap or replace file inspection. This 
preserves extension behavior, including read-dedup, and keeps file results 
identifiable in session history.

Use `bash` only for:

- `git`,
- `mise`, `pnpm`, `npm` scripts,
- compilers,
- linters,
- `rm`,
- `mv`
- `env`, except the cases where user directly asks for.

## Codemode

- Use codemode for its model APIs and for processing results from non-file-inspection tools.
- Batching calls alone is not a reason to use codemode.
- Do not assume nested calls preserve the behavior of direct calls.

# Output

- Never blame yourself and simply state what we need to do instead.
- Use consistent terminology.
- Be concise and direct. Use clear, everyday language and ASD-STE100 principles.
- Apply ASD-STE100 principles when writing any documentation or specifications.
- Do not use synonyms only for style.
- Prefer lists over tables.
- Do not overexplain the problem. Keep responses short. Do not repeat information.
- If a response covers multiple topics, use numbering to help the user follow a structured discussion.
