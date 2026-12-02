import {renderDiff, type Theme, type ToolRenderers} from "@earendil-works/pi-coding-agent"
import {stripTerminalSequences, Text, truncateToWidth, type Component} from "@earendil-works/pi-tui"

import type {BashDiff, FileDiff} from "./snapshot.ts"

type ResultRenderer = NonNullable<ToolRenderers["renderResult"]>
type DiffSection = {path: string, component: Component, edit: boolean}

type ToolDisplayApi = {
  version: 1,
  decorateTool<T extends ToolRenderers>(tool: T, adapter: {
    kind: "edit",
    overrideExistingRenderers: boolean,
  }): T,
}

const TOOL_DISPLAY_API_KEY = Symbol.for("pi-tool-display.api.v1")

type DisplayRuntime = typeof globalThis & {
  [TOOL_DISPLAY_API_KEY]?: ToolDisplayApi,
}

export function loadEditRenderer(): ResultRenderer | undefined {
  try {
    const api = (globalThis as DisplayRuntime)[TOOL_DISPLAY_API_KEY]
    if (api?.version !== 1 || typeof api.decorateTool !== "function") {
      return undefined
    }

    return api.decorateTool<ToolRenderers>({}, {
      kind: "edit",
      overrideExistingRenderers: true,
    }).renderResult
  }
  catch {
    return undefined
  }
}

function readDiff(details: unknown): BashDiff | undefined {
  if (!details || typeof details !== "object" || !("bashDiff" in details)) {
    return undefined
  }

  const diff = details.bashDiff as BashDiff | undefined
  return diff && Array.isArray(diff.files) && Array.isArray(diff.notices)
    ? diff
    : undefined
}

class BashResult implements Component {
  private width?: number
  private lines?: string[]

  constructor(
    readonly base: Component,
    private readonly sections: DiffSection[],
    private readonly notices: string[],
    private readonly theme: Theme,
    private readonly padding: number,
  ) {}

  invalidate(): void {
    this.width = undefined
    this.lines = undefined
    this.base.invalidate()
    for (const section of this.sections) {
      section.component.invalidate()
    }
  }

  render(width: number): string[] {
    if (this.width === width && this.lines) {
      return this.lines
    }

    const lines = [...this.base.render(width)]
    // Remove renderer padding at the join, not empty lines within command output.
    while (lines.length && !stripTerminalSequences(lines[lines.length - 1]).trim()) {
      lines.pop()
    }

    const innerWidth = Math.max(1, width - this.padding * 2)
    const pad = " ".repeat(this.padding)
    const append = (line: string) => lines.push(truncateToWidth(pad + line, width))
    for (const section of this.sections) {
      const rendered = section.component.render(innerWidth)
      const path = this.theme.fg("accent", stripTerminalSequences(section.path).replace(/[\r\n\t]/g, " "))
      if (section.edit && rendered.length) {
        append(rendered[0])
        append(path)
        for (const line of rendered.slice(1)) {
          append(line)
        }
      }
      else {
        append(path)
        for (const line of rendered) {
          append(line)
        }
      }
    }
    for (const notice of this.notices) {
      for (const line of new Text(this.theme.fg("warning", notice), 0, 0).render(innerWidth)) {
        append(line)
      }
    }
    this.width = width
    this.lines = lines
    return lines
  }
}

function renderDiffSection(
  file: FileDiff,
  editRenderer: ResultRenderer | undefined,
  options: Parameters<ResultRenderer>[1],
  theme: Theme,
  context: Parameters<ResultRenderer>[3],
  notices: string[],
): DiffSection {
  if (editRenderer && !file.binary) {
    try {
      const component = editRenderer({content: [], details: {diff: file.diff}}, options, theme, {
        ...context,
        args: {path: file.path},
        state: {},
        lastComponent: undefined,
        // A failed shell command can still make successful file changes.
        isError: false,
      })
      return {path: file.path, edit: true, component}
    }
    catch {
      const path = stripTerminalSequences(file.path).replace(/[\r\n\t]/g, " ")
      notices.push(`pi-tool-display edit renderer failed for ${path}; using basic diff display.`)
    }
  }

  return {
    path: file.path,
    edit: false,
    component: new Text(file.binary ? file.diff : renderDiff(file.diff, {filePath: file.path}), 0, 0),
  }
}

export function wrapBashRenderer(
  base: ToolRenderers | undefined,
  getEditRenderer: () => ResultRenderer | undefined = () => undefined,
): ToolRenderers {
  const renderResult: ResultRenderer = (result, options, theme, context) => {
    // The underlying renderer must receive its own prior component, not our wrapper.
    const prior = context.lastComponent
    const baseContext = {
      ...context,
      lastComponent: prior instanceof BashResult
        ? prior.base
        : prior,
    }
    const component = base?.renderResult?.(result, options, theme, baseContext)
      ?? new Text(result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n"), 0, 0)
    const diff = readDiff(result.details)
    if (options.isPartial || !diff || (!diff.files.length && !diff.notices.length)) {
      return component
    }

    const editRenderer = getEditRenderer()
    const notices = [...diff.notices]
    const sections = diff.files.map((file) => renderDiffSection(file, editRenderer, options, theme, context, notices))
    if (!editRenderer && diff.files.some((file) => !file.binary)) {
      notices.push("pi-tool-display edit renderer unavailable; using basic diff display.")
    }

    return new BashResult(
      component,
      sections,
      notices,
      theme,
      base?.renderShell === "self"
        ? context.outputPad
        : 0,
    )
  }

  return {...base, renderResult}
}
