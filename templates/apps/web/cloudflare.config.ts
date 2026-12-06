@if api
import { bindings, defineConfig } from "cf/config";
@endif
@if !api
import { defineConfig } from "cf/config";
@endif

export default defineConfig({
  worker: {
    name: "__NAME_PREFIX__-web",
@if api
    entrypoint: "src/worker.ts",
@endif
    compatibilityDate: "__COMPATIBILITY_DATE__",
@if api
    // Same origin as the Vite proxy gives in dev: the Worker runs first for /api/* and forwards it to
    // the api Worker. Everything else is served from assets (SPA).
    assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] },
    env: {
      API: bindings.worker({ worker: "__NAME_PREFIX__-api" }),
      ASSETS: bindings.assets(),
    },
@endif
@if !api
    // Assets only: no Worker code and nothing bound. Unknown paths fall back to index.html (SPA).
    assets: { notFoundHandling: "single-page-application" },
@endif
  },
});
