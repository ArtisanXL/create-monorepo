import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "__NAME_PREFIX__-api",
    entrypoint: "src/cloudflare.ts",
    compatibilityDate: "__COMPATIBILITY_DATE__",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      // Placeholder: create the Hyperdrive config yourself and put its id here. Locally the
      // connection string comes from scripts/cloudflare-dev.mjs, not from this committed file.
      __HYPERDRIVE_BINDING__: bindings.hyperdrive({ id: "REPLACE_WITH_YOUR_HYPERDRIVE_ID" }),
    },
  },
});
