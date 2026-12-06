# 0005. Runtime: Cloudflare Workers

- Status: accepted

## Context
This repo targets Cloudflare Workers. A Worker handles requests or events and reads its config
from bindings; it holds no long-running process.

## Decision
- Every App is its own Cloudflare Worker with a `cloudflare.config.ts` (its **Cloudflare config**).
  The repo has one Runtime; it is recorded as `"runtime": "cloudflare"` in `architecture.json`.
- Every Cloudflare config sets the `nodejs_compat` flag (postgres.js needs it) and a
  `compatibilityDate` that the generator pins per release.
@if api|worker
- **Database:** Postgres stays, reached through **Hyperdrive** (binding `__HYPERDRIVE_BINDING__`).
  `createDb` creates one client per request from the binding's `connectionString`. The Hyperdrive
  config is created by a human and its id goes into `cloudflare.config.ts`. Locally, `cf dev` reads
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING___HYPERDRIVE_BINDING__`, derived from
  `DATABASE_URL`.
@endif
@if worker
- **Jobs:** `worker` handles jobs in a `queue()` handler (Cloudflare Queues) and recurring jobs in
  a `scheduled()` handler (Cron Triggers). It produces to its own queue. `api` does not enqueue.
@endif
@if web
- **UI:** `web` serves its static assets in SPA mode.
@endif
@if api web
- **API access:** `web` calls `api` through a service binding behind `/api/*`, giving the same
  origin the Vite proxy gives locally. The two stay separate Workers.
@endif
- **Env:** `loadEnv(source)` reads the binding `env` on Cloudflare, not `process.env`.
- **Toolchain:** `cf` and Vite. `dev`, `build`, `deploy` and `deploy:dry-run` of each App run `cf`;
  the `cloudflare.config.ts` of an App holds its bindings and triggers, and `vite.config.ts` its
  build. Local state and build output live in the gitignored `.cloudflare/` of each App.
- **Tests:** the root Vitest config collects every project. `apps/api` and `apps/worker` have a
  `vitest.config.ts` with `@cloudflare/vitest-plugin`, so their tests run in workerd against the
  entry and its bindings (`queue()` and `scheduled()` included); packages, `web` and `scripts` stay
  on Node. Workers types come from `cf workers types`; the file (`.cloudflare/types/index.d.ts`)
  is generated before typecheck and gitignored.

## Deploying
- **Agents never deploy.** The guard hook blocks the `deploy` script and mutating Wrangler and `cf`
  commands (`wrangler deploy` without `--dry-run`, `wrangler secret put`, `cf deploy` without
  `--dry-run`, `cf workers secrets update`, `cf queues` and `cf hyperdrive` writes, and so on), in
  every invocation form. Read-only commands such as `cf workers secrets list` and `cf auth whoami`
  stay allowed. The `cf` list is deliberately a partial list of mutating commands, not a
  deny-by-default: other resource groups (`kv`, `d1`, `r2`, `dns`, `pages`, `workflows`, `containers`,
  `builds`, and so on) are not guarded. `cf deploy --help` is blocked too (fail-closed). The guard
  reads the command line statically, so aliases, variables, `echo ... | sh`, a package script named
  `cf`, powershell/cmd wrappers, unquoted Windows backslash paths and the wrappers it does not
  unwrap (`timeout`, `nice -n 5`, `sudo -u x`, `env -u FOO`, `env -S`, `stdbuf`, `setsid`, `npx -c`)
  are out of its reach.
- CI and agents run only `cf deploy --dry-run` (the `deploy:dry-run` script of each App).
- Deploying, creating Hyperdrive configs and queues, and putting secrets are done by humans.
