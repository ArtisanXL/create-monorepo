import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// workerd needs a Hyperdrive connection string to start. Tests never reach a database, so a
// placeholder is enough; a value already set (by scripts/cloudflare-dev.mjs) wins.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING___HYPERDRIVE_BINDING__ ??=
  "postgres://test:test@127.0.0.1:1/test";

export default defineConfig({
  plugins: [cloudflareTest({ config: true })],
});
