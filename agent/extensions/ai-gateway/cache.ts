import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface CatalogState {
  modelsFetchedAt: number | null;
  modelsExpireAt: number | null;
  models: ProviderModelConfig[] | null;
}

export const EMPTY_STATE: CatalogState = {
  modelsFetchedAt: null,
  modelsExpireAt: null,
  models: null,
};

export function createCache() {
  const STATE_PATH = join(getAgentDir(), "pi-cpa.json");

  async function read(): Promise<CatalogState> {
    try {
      const parsed = JSON.parse(await readFile(STATE_PATH, "utf8")) as Partial<CatalogState>;
      return {
        modelsFetchedAt: typeof parsed?.modelsFetchedAt === "number" ? parsed.modelsFetchedAt : null,
        modelsExpireAt: typeof parsed?.modelsExpireAt === "number" ? parsed.modelsExpireAt : null,
        models: Array.isArray(parsed?.models) ? parsed.models : null,
      };
    } catch {
      return { ...EMPTY_STATE };
    }
  }

  async function write(next: CatalogState): Promise<void> {
    try {
      await mkdir(dirname(STATE_PATH), { recursive: true });
      await writeFile(STATE_PATH, JSON.stringify(next, null, 2));
    } catch {
      // A cache write failure must not prevent use of the fetched catalog.
    }
  }

  return { read, write };
}
