# bash-diff

Adds styled unified diffs below normal bash output, inside the same tool-result
container. The command, streaming output, errors, timeout, and cancellation
remain controlled by the existing bash tool. The renderer wraps the current
renderer, including `pi-tool-display`, rather than replacing it.

Run `/reload` to load the extension. No settings are required.

## File selection and snapshots

- Covers agent calls to `bash`, not manual `!` or `!!` commands.
- Covers the Git repository that contains pi's working directory. A command
  that changes directories within that repository is covered. Changes outside
  that repository, including inside a remote container, are not covered.
  For Linux containers, run pi inside the container to observe its files.
- Includes tracked files and non-ignored untracked files. Does not follow
  symlinks or enter Git submodules.
- Reads file contents before and after each call. Does not use file timestamps
  to decide whether contents changed. Existing edits form the initial baseline.
- Stores snapshots in RAM only and releases them after the call. Does not
  create a private Git repository, stage files, or write to the project's index.
  The operating system can still swap RAM to disk.
- Uses read-only Git queries with optional Git locks disabled. Outside a Git
  repository, bash output is unchanged.
- Changes made by concurrent commands or external processes can appear in the
  diff. Background changes after the final snapshot do not appear.
- Diffs are display-only. Normal output and structured results sent to the
  model remain unchanged. The diff is retained in tool-result details so it
  can render after resume.

## Limits

Limits are defined in `config.ts`:

- 2 MiB per file and 128 MiB of file contents per snapshot.
- At most 100 changed files and 512 KiB of diff text per result.
- Diff layout, colors, wrapping, and collapsed/expanded line limits follow
  the current `pi-tool-display` settings for each file.
- Binary file changes get a notice, not a text diff.
- Files that exceed limits or cannot be read get a notice. Snapshot failures
  do not block shell commands.

Snapshots add file reads before and after every bash call. Two snapshots can
be in memory at once, plus diff and renderer data. Parallel bash calls can
increase memory use. Diff details are saved in the normal session journal;
full baseline snapshots are not saved.

The diff uses the edit adapter from the running `pi-tool-display` extension.
Each file uses the package's edit diff renderer, including its summary,
separators, line-number gutter, syntax highlighting, and change backgrounds.
The adapter is read from `Symbol.for("pi-tool-display.api.v1")`, the runtime
registry used by the package's consumer helper. No package imports, install
paths, or custom config overrides are required. This registry key is confirmed
in upstream source but is less formally documented than the consumer export.
If `pi-tool-display` is absent or its adapter is unavailable, the extension
shows a basic pi diff and a notice. There is no added blank line between bash
output and the diff summary.
