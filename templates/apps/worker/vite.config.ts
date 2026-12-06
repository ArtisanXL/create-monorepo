import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Without an explicit port the plugin probes for one starting at 9229 and loses the race against
// Workers started at the same moment. scripts/cloudflare-dev.mjs sets this per dev server; the
// fallback keeps a plain `cf dev` on a port of its own.
const inspectorPort = Number(process.env.CLOUDFLARE_INSPECTOR_PORT) || 9231;

export default defineConfig({
  plugins: [cloudflare({ inspectorPort })],
});
