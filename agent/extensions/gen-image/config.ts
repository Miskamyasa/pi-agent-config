export interface ImageProviderConfig {
  apiUrl: string;
  apiKey: string;
  models: string[];
}

export interface ImageConfig {
  providers: Record<string, ImageProviderConfig>;
  errors: string[];
}

export function parseConfig(value: unknown): ImageConfig {
  const result: ImageConfig = { providers: {}, errors: [] };
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    result.errors.push("Config must be an object of provider entries.");
    return result;
  }
  for (const [name, entry] of Object.entries(value)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
      result.errors.push("Provider names must contain only letters, numbers, hyphens, or underscores.");
      continue;
    }
    const invalid = () => result.errors.push(`Provider ${name} requires an HTTP(S) apiUrl, an environment apiKey reference, and a non-empty models list.`);
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      invalid();
      continue;
    }
    const { apiUrl, apiKey, models } = entry as Record<string, unknown>;
    if (typeof apiUrl !== "string" || typeof apiKey !== "string"
      || !/^\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})$/.test(apiKey)
      || !Array.isArray(models) || models.length === 0
      || models.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())) {
      invalid();
      continue;
    }
    try {
      const url = new URL(apiUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        invalid();
        continue;
      }
    } catch {
      invalid();
      continue;
    }
    result.providers[name] = { apiUrl: apiUrl.replace(/\/+$/, ""), apiKey, models: [...new Set(models)] };
  }
  return result;
}
