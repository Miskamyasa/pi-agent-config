import type {ProviderModelConfig} from "@earendil-works/pi-coding-agent"

const DEFAULT_CONTEXT_WINDOW = 199984
const DEFAULT_MAX_OUTPUT_TOKENS = 65536
const MODELS_DEV_URL = "https://models.dev/api.json"
const MODELS_DEV_MODELS_URL = "https://models.dev/models.json"
const ZERO_COST = {input: 0, output: 0, cacheRead: 0, cacheWrite: 0}
const CPA_COMPAT = {supportsDeveloperRole: false}

// Limit the thinking levels to those supported by CLIProxyAPI.
const CPA_THINKING_LEVEL_MAP: Extract<ProviderModelConfig, {type?: "chat"}>["thinkingLevelMap"] = {
  minimal: null,
  low: null,
  medium: null,
  xhigh: null,
  high: "high",
  max: "max",
}

type ModelsDevData = {
  // A provider prefix from a model id need not exist in the fetched catalog.
  providers: Partial<Record<string, ModelsDevProvider>> | null,
  flat: Record<string, ModelsDevModel> | null,
}

type ModelsDevProvider = {
  models?: Record<string, ModelsDevModel>,
}

type ModelsDevModel = {
  limit?: {context?: number, output?: number},
  cost?: {
    input?: number,
    output?: number,
    cache_read?: number,
    cache_write?: number,
  },
  modalities?: {input?: string[]},
}

const normalize = (s: string) => s.toLowerCase().replace(/[\s\-/.]/g, "")
const isPositive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0

function formatName(id: string): string {
  const segments = id.split("/")
  return segments[segments.length - 1].replace(/-/g, " ").trim()
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url)
  if (!res.ok) {
    return null
  }
  return (await res.json()) as T
}

async function fetchCatalog(): Promise<ModelsDevData> {
  const [providers, flat] = await Promise.all([
    fetchJson<Record<string, ModelsDevProvider>>(MODELS_DEV_URL).catch(() => null),
    fetchJson<Record<string, ModelsDevModel>>(MODELS_DEV_MODELS_URL).catch(() => null),
  ])
  return {providers, flat}
}

export function createMetadataLoader() {
  let catalogPromise: Promise<ModelsDevData | null> | null = null

  return async function loadModelMetadata(): Promise<ModelsDevData | null> {
    catalogPromise ??= fetchCatalog().catch(() => null)
    return catalogPromise
  }
}

function resolveProvider(id: string): string | null {
  if (id.includes("/")) {
    const prefix = id.split("/")[0].toLowerCase()
    // models.dev lists Codex models under OpenAI.
    if (prefix === "cdx" || prefix === "codex") {
      return "openai"
    }
    return prefix
  }
  if (id.startsWith("claude-")) {
    return "anthropic"
  }
  if (id.startsWith("gpt-")) {
    return "openai"
  }
  return null
}

function modelKey(id: string): string {
  return id.includes("/") ? id.slice(id.indexOf("/") + 1) : id
}

function findModel(models: Record<string, ModelsDevModel>, key: string): ModelsDevModel | undefined {
  if (Object.hasOwn(models, key)) {
    return models[key]
  }
  const want = normalize(key)
  return Object.entries(models).find(([k]) => normalize(k) === want)?.[1]
}

function findInFlat(flat: Record<string, ModelsDevModel>, id: string): ModelsDevModel | undefined {
  const want = normalize(modelKey(id))
  return Object.entries(flat).find(
    ([k]) => normalize(k.split("/").pop() ?? "") === want,
  )?.[1]
}

export function buildModel(id: string, cat: ModelsDevData | null): ProviderModelConfig {
  const provider = resolveProvider(id)
  let entry = cat?.providers && provider
    ? findModel(cat.providers[provider]?.models ?? {}, modelKey(id))
    : undefined
  if (!entry && cat?.flat) {
    entry = findInFlat(cat.flat, id)
  }

  const common = {
    id,
    name: formatName(id),
    reasoning: true,
    thinkingLevelMap: CPA_THINKING_LEVEL_MAP,
  }
  const limit = entry?.limit
  if (!entry || !limit || !isPositive(limit.context) || !isPositive(limit.output)) {
    return {
      ...common,
      input: ["text"],
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      cost: ZERO_COST,
      compat: CPA_COMPAT,
    }
  }
  const cost = entry.cost ?? {}
  return {
    ...common,
    input: (entry.modalities?.input ?? ["text"]).filter((t) => t === "text" || t === "image"),
    contextWindow: limit.context,
    maxTokens: limit.output,
    cost: {
      input: cost.input ?? 0,
      output: cost.output ?? 0,
      cacheRead: cost.cache_read ?? 0,
      cacheWrite: cost.cache_write ?? 0,
    },
    compat: CPA_COMPAT,
  }
}
