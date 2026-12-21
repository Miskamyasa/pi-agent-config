import type {ExtensionAPI, ExtensionContext, ProviderModelConfig} from "@earendil-works/pi-coding-agent"

import {createCache, EMPTY_STATE, type CatalogState} from "./cache.ts"
import {buildModel, createMetadataLoader} from "./model-metadata.ts"

const PROVIDER_ID = "cpa"
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_BASE_URL = "http://localhost:8317"

async function fetchModelEntries(baseUrl: string, ctx: ExtensionContext): Promise<{id: string}[]> {
  const apiKey = await ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID)
  const headers: Record<string, string> = {}
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
  }

  const res = await fetch(`${baseUrl}/v1/models`, {headers})
  if (!res.ok) {
    throw new Error(`/v1/models returned HTTP ${res.status}`)
  }

  const body = (await res.json()) as {data?: {id: string}[]}
  const entries = body.data ?? []
  if (!entries.length) {
    throw new Error("/v1/models returned empty list")
  }

  return entries
}

export function createCatalog() {
  const envUrl = typeof process !== "undefined"
    ? process.env.AI_PROXY_URL
    : undefined
  // An empty AI_PROXY_URL means "not set", so the fallback covers it too.
  const baseUrl = envUrl === undefined || envUrl === "" ? DEFAULT_BASE_URL : envUrl
  const cache = createCache()
  const loadModelMetadata = createMetadataLoader()
  let state: CatalogState = {...EMPTY_STATE}
  let refreshInFlight: Promise<ProviderModelConfig[]> | null = null

  function registerModels(pi: ExtensionAPI, models: ProviderModelConfig[]): void {
    pi.registerProvider(PROVIDER_ID, {
      name: "AI Gateway",
      baseUrl: baseUrl + "/v1",
      apiKey: "$CPA_API_KEY",
      api: "openai-completions",
      models,
    })
  }

  async function fetchModels(ctx: ExtensionContext): Promise<ProviderModelConfig[]> {
    const entries = await fetchModelEntries(baseUrl, ctx)
    const metadata = await loadModelMetadata()

    const models = entries.map((model) => buildModel(model.id, metadata))
    state = {modelsFetchedAt: Date.now(), modelsExpireAt: Date.now() + CATALOG_TTL_MS, models}
    await cache.write(state)
    return models
  }

  async function refreshModels(pi: ExtensionAPI, ctx: ExtensionContext): Promise<ProviderModelConfig[]> {
    try {
      const models = await fetchModels(ctx)
      registerModels(pi, models)
      return models
    }
    catch (error) {
      if (state.models?.length) {
        return state.models
      }
      throw error
    }
  }

  async function registerCachedModels(pi: ExtensionAPI): Promise<void> {
    state = await cache.read()
    registerModels(pi, state.models ?? [])
  }

  function getModelsFetchedAt(): number | null {
    return state.modelsFetchedAt
  }

  async function ensureModels(
    pi: ExtensionAPI,
    ctx: ExtensionContext,
    opts: {force: boolean},
  ): Promise<ProviderModelConfig[]> {
    if (refreshInFlight) {
      return refreshInFlight
    }
    if (!opts.force && state.modelsExpireAt !== null && Date.now() < state.modelsExpireAt) {
      return state.models ?? []
    }
    refreshInFlight = refreshModels(pi, ctx).finally(() => {
      refreshInFlight = null
    })

    return refreshInFlight
  }

  return {registerCachedModels, getModelsFetchedAt, ensureModels}
}
