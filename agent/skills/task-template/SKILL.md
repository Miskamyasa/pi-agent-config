---
name: task-template
description: Draft or revise a Markdown task specification with verifiable requirements. Use when the user asks to turn task notes into a specification or apply the task template.
---

# Task Template

Use the template below to draft or revise the task specification. Use only the
user's confirmed requirements and the applicable sources of truth. If required
information is missing or conflicting, report `Missing Context`, ask focused
questions, and wait for clarification. Do not start implementation as part of
this skill.

Return the completed specification as Markdown. Keep the headings in the order
shown.

```markdown
# [Task title]

Replace the placeholders and remove the guidance. Remove prompts that do not
apply. Write “None” if there are no existing rules or non-goals.

Make each requirement specific enough to verify. Do not invent missing rules or
contracts. Record missing or conflicting information and get clarification
before implementation.

## Goal

[State the specific result and the flow, system, or boundary it affects.]

## Required behavior

List requirements separately, in flow order. State who acts, under what
conditions, and with what result. Include relevant alternate, negative,
boundary, cancellation, and retry outcomes. Specify what changes and what must
not change. State ordering, timing, persistence, side effects, and delivery
limits when they matter. Use exact values, comparisons, and counts when
required.

1. [Actor or system] [action] under [conditions]; [observable result].
2. When [condition or boundary], [result or state change]; [state or side
   effect] remains unchanged.
3. If [alternate, failure, cancellation, or retry condition], [outcome].
4. [Required order, timing, persistence, or delivery constraint, with limits.]

## Existing rules used exactly

List the existing rules this task uses without changing them. Give exact
conditions, formulas, and values where applicable. Link each rule to its source
of truth. Do not resolve missing or conflicting rules by assumption.

- [Existing rule, formula, or constraint; source path or link.]

## Explicit non-goals

Name the adjacent behavior and changes that are outside this task. State
boundaries explicitly; do not assume an omission will prevent scope expansion.

- Do not [add, change, or define excluded behavior or an adjacent flow].
- Do not [change a named contract, existing behavior, or artifact].
- Do not [add an excluded dependency, abstraction, or unrelated work].

## Acceptance criteria

Make each criterion verifiable. Cover the required behavior and existing rules,
including applicable negative outcomes and unchanged state. Do not add product
rules that are absent from the sections above.

- [Required behavior and rules work; specify the evidence or tests that prove
  them, including relevant conditions and boundaries.]
- [Named existing behavior, state, contracts, or artifacts remain unchanged;
  specify how to verify this.]
- [List the relevant tests and checks that must pass after implementation.]
```
