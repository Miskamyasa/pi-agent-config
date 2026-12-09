export type ContextFileSnapshot = {
  path: string,
  content: string,
}

export type ContextDetails = {
  files: string[],
  /** Optional because older session messages contain paths only. */
  snapshots?: ContextFileSnapshot[],
}
