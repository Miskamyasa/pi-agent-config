import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseConfig } from "./config.ts";
import { generateImages, IMAGE_API } from "./images.ts";

export default async function genImage(pi: ExtensionAPI): Promise<void> {
  const path = join(getAgentDir(), "extensions", "gen-image", "config.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      warnOnce(pi, `Cannot read ${path}.`);
    }
    return;
  }
  if (!text.trim()) {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    warnOnce(pi, `Invalid JSON in ${path}.`);
    return;
  }
  const config = parseConfig(parsed);
  if (config.errors.length) warnOnce(pi, `${path}: ${config.errors.join(" ")}`);
  for (const [name, provider] of Object.entries(config.providers)) {
    // A separate provider ID prevents replacing a chat provider with the same config name.
    pi.registerProvider(`gen-image-${name}`, {
      name: `gen-image: ${name}`,
      baseUrl: provider.apiUrl,
      apiKey: provider.apiKey,
      models: provider.models.map((id) => ({
        type: "image",
        id,
        name: id,
        api: IMAGE_API,
        input: ["text"],
        output: ["image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      })),
      images: { [IMAGE_API]: { generateImages } },
    });
  }
}

function warnOnce(pi: ExtensionAPI, message: string): void {
  let pending = true;
  pi.on("session_start", (_event, ctx) => {
    if (!pending) {
      return;
    }
    pending = false;
    ctx.ui.notify(`gen-image: ${message}`, "warning");
  });
}
