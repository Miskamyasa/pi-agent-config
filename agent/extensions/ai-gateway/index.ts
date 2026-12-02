import type {ExtensionAPI} from "@earendil-works/pi-coding-agent"

import {createCatalog} from "./catalog.ts"

const {ensureModels, getModelsFetchedAt, registerCachedModels} = createCatalog()

export default async function aiGateway(pi: ExtensionAPI): Promise<void> {
  await registerCachedModels(pi)

  pi.on("session_start", async (event, ctx) => {
    if (event.reason !== "startup" && event.reason !== "reload") {
      return
    }
    try {
      await ensureModels(pi, ctx, {force: false})
    }
    catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      ctx.ui.notify(`AI Gateway: could not load models — ${reason}.`, "warning")
    }
  })

  pi.registerCommand("gw:refresh", {
    description: "Refresh the AI Gateway model catalog from /v1/models",
    handler: async (_args, ctx) => {
      const before = getModelsFetchedAt()
      try {
        const models = await ensureModels(pi, ctx, {force: true})
        if (before !== null && getModelsFetchedAt() === before) {
          ctx.ui.notify(
            "AI Gateway: refresh failed — using "
              + `${models.length} cached models (from ${new Date(before).toLocaleString()})`,
            "warning",
          )
        }
        else {
          ctx.ui.notify(`AI Gateway: refreshed ${models.length} models`, "info")
        }
      }
      catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        ctx.ui.notify(`AI Gateway: model refresh failed — ${reason}`, "error")
      }
    },
  })
}
