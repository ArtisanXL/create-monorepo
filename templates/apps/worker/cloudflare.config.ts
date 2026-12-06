import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "__NAME_PREFIX__-worker",
    entrypoint: "src/cloudflare.ts",
    compatibilityDate: "__COMPATIBILITY_DATE__",
    compatibilityFlags: ["nodejs_compat"],
    triggers: [
      // One cron per job that has a `cron` in src/jobs/. Keep them in sync (a test checks it).
      triggers.scheduled({ schedule: "*/5 * * * *" }),
      // The worker consumes its own queue (`queue()`) and produces to it (`scheduled()`).
      // Create the queue yourself.
      triggers.queue({ name: "__NAME_PREFIX__-jobs" }),
    ],
    env: {
      // Placeholder: create the Hyperdrive config yourself and put its id here. Locally the
      // connection string comes from scripts/cloudflare-dev.mjs, not from this committed file.
      __HYPERDRIVE_BINDING__: bindings.hyperdrive({ id: "REPLACE_WITH_YOUR_HYPERDRIVE_ID" }),
      JOBS: bindings.queue({ name: "__NAME_PREFIX__-jobs" }),
    },
  },
});
