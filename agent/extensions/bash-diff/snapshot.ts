import {execFile} from "node:child_process"
import {constants} from "node:fs"
import {type FileHandle, lstat, open, realpath} from "node:fs/promises"
import {isAbsolute, relative, resolve} from "node:path"
import {promisify} from "node:util"

import {generateDiffString, truncateHead} from "@earendil-works/pi-coding-agent"

import {MAX_DIFF_BYTES, MAX_DIFF_FILES, MAX_FILE_BYTES, MAX_SNAPSHOT_BYTES} from "./config.ts"

const exec = promisify(execFile)

export type Snapshot = {
  root: string,
  files: Map<string, Buffer>,
  skipped: Set<string>,
}

export type FileDiff = {
  path: string,
  diff: string,
  added: number,
  removed: number,
  binary?: boolean,
}

export type BashDiff = {
  files: FileDiff[],
  notices: string[],
}

const GIT_OVERRIDE_KEYS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]

async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  // A shell's inherited Git overrides must not redirect these read-only queries.
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_OVERRIDE_KEYS.includes(key))),
    GIT_OPTIONAL_LOCKS: "0",
  }
  const {stdout} = await exec("git", ["--no-optional-locks", "-C", cwd, ...args], {
    env,
    signal,
    timeout: 10_000,
    maxBuffer: 8 * 1024 * 1024,
    encoding: "utf8",
  })
  return stdout
}

export async function repositoryRoot(cwd: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    return (await git(cwd, ["rev-parse", "--show-toplevel"], signal)).trimEnd()
  }
  catch (error) {
    if (error && typeof error === "object" && "stderr" in error
        && String(error.stderr).includes("not a git repository")) {
      return undefined
    }
    throw error
  }
}

function isInside(root: string, path: string): boolean {
  const name = relative(root, path)
  return name !== ".." && !name.startsWith("../") && !isAbsolute(name)
}

function collectCandidateNames(listed: string, previous?: Snapshot): Set<string> {
  const names = new Set(listed.split("\0").filter(Boolean))
  // Still compare a file if the command removes it from Git or adds it to an ignore rule.
  for (const name of previous?.files.keys() ?? []) {
    names.add(name)
  }

  return names
}

async function readBoundedFile(handle: FileHandle, maxBytes: number): Promise<Buffer | undefined> {
  // Read one extra byte to detect files that grow after lstat without an unbounded buffer.
  const data = Buffer.alloc(maxBytes + 1)
  let length = 0
  while (length < data.length) {
    const read = await handle.read(data, length, data.length - length, null)
    if (read.bytesRead === 0) {
      break
    }
    length += read.bytesRead
  }

  return length === data.length ? undefined : Buffer.from(data.subarray(0, length))
}

export async function takeSnapshot(
  root: string,
  signal?: AbortSignal,
  previous?: Snapshot,
): Promise<Snapshot> {
  const listed = await git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], signal)
  const names = collectCandidateNames(listed, previous)
  const snapshot: Snapshot = {root, files: new Map(), skipped: new Set(previous?.skipped)}
  let bytes = 0
  const canonicalRoot = await realpath(root)

  for (const name of [...names].sort()) {
    signal?.throwIfAborted()
    if (snapshot.skipped.has(name)) {
      continue
    }
    const path = resolve(root, name)
    if (!isInside(root, path)) {
      snapshot.skipped.add(name)
      continue
    }
    try {
      const stat = await lstat(path)
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES || bytes + stat.size > MAX_SNAPSHOT_BYTES
          || !isInside(canonicalRoot, await realpath(path))) {
        snapshot.skipped.add(name)
        continue
      }

      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const content = await readBoundedFile(handle, Math.min(stat.size, MAX_FILE_BYTES, MAX_SNAPSHOT_BYTES - bytes))
        if (content === undefined) {
          snapshot.skipped.add(name)
          continue
        }

        snapshot.files.set(name, content)
        bytes += content.length
      }
      finally {
        await handle.close()
      }
    }
    catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        continue
      }
      snapshot.skipped.add(name)
    }
  }

  return snapshot
}

export function compareSnapshots(before: Snapshot, after: Snapshot): BashDiff {
  const result: BashDiff = {files: [], notices: []}
  const skipped = new Set([...before.skipped, ...after.skipped])
  let bytes = 0
  let omitted = 0
  for (const name of new Set([...before.files.keys(), ...after.files.keys()])) {
    if (skipped.has(name)) {
      continue
    }
    const old = before.files.get(name)
    const next = after.files.get(name)
    if (old && next && old.equals(next)) {
      continue
    }
    if (result.files.length >= MAX_DIFF_FILES || bytes >= MAX_DIFF_BYTES) {
      omitted++
      continue
    }
    if (old?.includes(0) || next?.includes(0)) {
      result.files.push({path: name, diff: "Binary file changed", added: 0, removed: 0, binary: true})
      continue
    }
    const generated = generateDiffString(old?.toString("utf8") ?? "", next?.toString("utf8") ?? "").diff
    const limited = truncateHead(generated, {maxBytes: MAX_DIFF_BYTES - bytes, maxLines: 10_000})
    const lines = limited.content.split("\n")
    const diff: FileDiff = {
      path: name,
      diff: limited.content,
      added: lines.filter((line) => line.startsWith("+")).length,
      removed: lines.filter((line) => line.startsWith("-")).length,
    }
    // Empty files and changes limited to line-ending metadata can have no display lines.
    if (!generated) {
      diff.diff = old === undefined
        ? "Empty file created"
        : next === undefined
          ? "Empty file deleted"
          : "File contents changed"
    }
    result.files.push(diff)
    bytes += Buffer.byteLength(limited.content)
    if (limited.truncated) {
      result.notices.push(`Diff truncated: ${name}`)
    }
  }
  if (skipped.size) {
    result.notices.push(`${skipped.size} files not compared (size or memory limit, unreadable, or not regular files).`)
  }
  if (omitted) {
    result.notices.push(`${omitted} changed files omitted from the diff (display limit).`)
  }
  return result
}
