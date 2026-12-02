import type {AssistantImages, ImagesFunction} from "@earendil-works/pi-ai"

export const IMAGE_API = "gen-image-openai"
const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0
}

async function downloadImage(url: string, fetchImage: typeof fetch, signal?: AbortSignal) {
  const parsed = new URL(url)
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("Image download requires an HTTP(S) URL without embedded credentials.")
  }
  // Image URLs can point to another host. Never send generation credentials.
  const response = await fetchImage(parsed.href, {signal, credentials: "omit"})
  if (!response.ok) {
    throw new Error(`Image download returned HTTP ${response.status}.`)
  }
  const mimeType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
  if (!mimeType || !["image/png", "image/jpeg", "image/webp"].includes(mimeType)) {
    await response.body?.cancel()
    throw new Error("Image download returned an unsupported image format.")
  }
  if (!response.body) {
    throw new Error("Image download returned no data.")
  }
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) {
        break
      }
      size += value.byteLength
      if (size > MAX_DOWNLOAD_BYTES) {
        throw new Error("Image download exceeds 30 MiB.")
      }
      chunks.push(value)
    }
  }
  finally {
    await reader.cancel()
    reader.releaseLock()
  }
  if (!size) {
    throw new Error("Image download returned no data.")
  }
  return {
    type: "image" as const,
    data: Buffer.concat(chunks).toString("base64"),
    mimeType,
  }
}

export const generateImages: ImagesFunction = async (model, context, options) => {
  const result: AssistantImages = {
    api: model.api,
    provider: model.provider,
    model: model.id,
    output: [],
    stopReason: "error",
    timestamp: Date.now(),
  }
  try {
    options?.signal?.throwIfAborted()
    if (context.input.some((block) => block.type !== "text")) {
      throw new Error("Image editing is not supported. Supply text input only.")
    }
    const prompt = context.input.map((block) => block.type === "text" ? block.text : "").join("\n")
    if (!prompt.trim()) {
      throw new Error("Image generation requires a text prompt.")
    }
    if (options?.size !== undefined || options?.aspectRatio !== undefined) {
      throw new Error("Image generation uses the endpoint's default size and aspect ratio.")
    }
    if (!options?.apiKey) {
      throw new Error("Image generation requires a configured API key.")
    }

    const payload = {model: model.id, prompt}
    const replacement = await options.onPayload?.(payload, model)
    const headers = new Headers({"Content-Type": "application/json", ...model.headers})
    headers.set("Authorization", `Bearer ${options.apiKey}`)
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (value === null) {
        headers.delete(name)
      }
      else {
        headers.set(name, value)
      }
    }
    const signal = options.timeoutMs === undefined
      ? options.signal
      : AbortSignal.any([
        ...(options.signal ? [options.signal] : []),
        AbortSignal.timeout(options.timeoutMs),
      ])
    const response = await (options.fetch ?? fetch)(`${model.baseUrl.replace(/\/+$/, "")}/images/generations`, {
      method: "POST",
      headers,
      body: JSON.stringify(replacement === undefined ? payload : replacement),
      signal,
    })
    await options.onResponse?.({status: response.status, headers: Object.fromEntries(response.headers)}, model)
    if (!response.ok) {
      throw new Error(`Image generation returned HTTP ${response.status}.`)
    }
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body.data) || !body.data.length) {
      throw new Error("Image generation returned no images.")
    }
    const mimeType = body.output_format === undefined || body.output_format === "png" ? "image/png"
      : body.output_format === "jpeg" ? "image/jpeg"
        : body.output_format === "webp" ? "image/webp" : undefined
    if (!mimeType) {
      throw new Error("Image generation returned an unsupported image format.")
    }
    const output: AssistantImages["output"] = []
    for (const item of body.data) {
      if (isRecord(item) && typeof item.b64_json === "string" && item.b64_json) {
        output.push({type: "image", data: item.b64_json, mimeType})
      }
      else if (isRecord(item) && typeof item.url === "string" && item.url) {
        output.push(await downloadImage(item.url, options.fetch ?? fetch, signal))
      }
      else {
        throw new Error("Image generation requires data[].b64_json or data[].url.")
      }
    }
    const [first] = body.data as unknown[]
    if (isRecord(first) && typeof first.generation_id === "string") {
      result.responseId = first.generation_id
    }
    if (isRecord(body.usage)) {
      const input = tokenCount(body.usage.input_tokens)
      const outputTokens = tokenCount(body.usage.output_tokens)
      result.usage = {
        input,
        output: outputTokens,
        imageOutput: isRecord(body.usage.output_tokens_details)
          ? tokenCount(body.usage.output_tokens_details.image_tokens) : undefined,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: typeof body.usage.total_tokens === "number"
          ? tokenCount(body.usage.total_tokens) : input + outputTokens,
        cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
      }
    }
    result.output = output
    result.stopReason = "stop"
  }
  catch (error) {
    result.stopReason = options?.signal?.aborted ? "aborted" : "error"
    result.errorMessage = error instanceof Error ? error.message : String(error)
  }
  return result
}
