export type ImageProviderConfig = {
  apiUrl: string,
  apiKey: string,
  models: string[],
}

export type ImageConfig = {
  providers: Record<string, ImageProviderConfig>,
  errors: string[],
}

const PROVIDER_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const API_KEY_PATTERN = /^\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})$/

/** Non-empty list of trimmed model ids, or undefined when any entry is invalid. */
function parseModelIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined
  }
  const ids: string[] = []
  for (const id of value as unknown[]) {
    if (typeof id !== "string" || !id.trim() || id !== id.trim()) {
      return undefined
    }
    ids.push(id)
  }
  return ids
}

export function parseConfig(value: unknown): ImageConfig {
  const result: ImageConfig = {providers: {}, errors: []}
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    result.errors.push("Config must be an object of provider entries.")
    return result
  }
  for (const [name, entry] of Object.entries(value)) {
    if (!PROVIDER_NAME_PATTERN.test(name)) {
      result.errors.push("Provider names must contain only letters, numbers, hyphens, or underscores.")
      continue
    }
    const invalid = () => result.errors.push(
      `Provider ${name} requires an HTTP(S) apiUrl, an environment apiKey reference, and a non-empty models list.`,
    )
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      invalid()
      continue
    }
    const {apiUrl, apiKey, models} = entry as Record<string, unknown>
    const modelIds = parseModelIds(models)
    if (typeof apiUrl !== "string" || typeof apiKey !== "string"
      || !API_KEY_PATTERN.test(apiKey)
      || modelIds === undefined) {
      invalid()
      continue
    }
    try {
      const url = new URL(apiUrl)
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        invalid()
        continue
      }
    }
    catch {
      invalid()
      continue
    }
    result.providers[name] = {apiUrl: apiUrl.replace(/\/+$/, ""), apiKey, models: [...new Set(modelIds)]}
  }
  return result
}
