---
name: plan
description: >- 
  Discovers and plans an implementation safely in two stages: an approved discovery report, followed by a dependency-ordered implementation plan validated by the reviewer agent. Use this skill when the user requires a planning phase or a non-trivial task needs a reviewed plan.
---

# Plan

## Required Sources

- Read every applicable `AGENTS.md` before proceeding.
- Read every reference provided in the input.
- Treat higher-priority instructions and architecture boundaries as
  constraints, not assumptions.

## Stage Selection

- If the conversation has no user-approved discovery for this input,
  run Stage 1 only.
- If the user approved discovery and resolved its blockers, run Stage 2.

## Stage 1 — Discovery

1. If owners are unclear, run an architecture scout before targeted
   direct research.
2. Map each requirement to its owner, existing mechanism, and
   integration boundary.
3. Identify source conflicts, missing contracts, inaccessible
   references, and unsupported assumptions.
4. Return at most 30 lines. Do not include implementation steps.
5. Wait for user approval.

Report `Missing Context` and halt if required context or ownership is missing.

### Discovery Output

```markdown
## Problem

_your understanding of the goal_

## Ownership and Boundaries

- _requirement → owner → existing mechanism_

## Conflicts or Missing Context

- _blocking items, or `None`_

## Assumptions

- _assumptions made during research and discovery_

## Readiness

`Ready for planning` or `Missing Context`
```

## Stage 2 — Implementation Plan

1. Use the approved discovery as a hard constraint.
2. Research gaps directly. Send scouts to areas the discovery did not cover.
3. Reuse existing architecture and mechanisms. Follow KISS and YAGNI.
4. Draft a dependency-ordered plan from small utilities and components
   to full flows AND SHOW IT TO USER IF NOTHING IS IN DRIFT WITH THE GOAL.
5. When the draft is approved, validate it through the reviewer agent.
   Use the `review-plan` skill when it is available.

### Plan Rules

- If an approved plan needs correction or broader scope, report the
  blocker and affected step. Stop until the user approves a revised
  plan. Do not work around it.
- Ground every step in the approved sources and code. Do not speculate.
- Keep assumptions explicit and minimal. They must not override an
  architecture boundary.
- Give each step an exact dependency prerequisite.
- Name at least one changed file, function, type, or configuration value
  per step.
- Do not include dead-code or no-op steps.
- End with a clean-up step that removes specific obsolete implementation
  artifacts.

### Plan Output

```markdown
## Problem Statement

_One short paragraph_

## Missing Context

_List blockers and halt, or omit this section_

## Assumptions

- _minimal assumptions_

## Plan Summary

_Dependency chains and rationale_

## Implementation Steps

### Step: S1

Title: Specific action
Intent: What changes and why
Dependencies: Exact prerequisites

#### Scope

- _files, functions, types, or config_

#### Acceptance Criteria

- _short, verifiable outcomes_
```
