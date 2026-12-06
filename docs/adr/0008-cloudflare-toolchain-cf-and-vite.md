# 8. Cloudflare toolchain: `cf`, Vite and the Workers Vitest plugin replace Wrangler

Status: accepted (2026-12-06)

Partially supersedes ADR-0005 ("Dev", "Deploy", "Templates" and "Tests" sections). Everything else
in ADR-0005 stands.

## Context

ADR-0005 builds every App of a `cloudflare` generated repo on Wrangler: `wrangler.jsonc`,
`wrangler dev|deploy|types`, and a Node-only root Vitest config with the Workers pool Deferred.
Cloudflare now ships the `cf` CLI (1.0 release candidate) with `cloudflare.config.ts`, a Vite-based
build for Workers, and `@cloudflare/vitest-plugin`. `web` already runs on `@cloudflare/vite-plugin`;
`api` and `worker` are the only Apps still on Wrangler's own bundler.

## Decision

- **Scope:** only the `cloudflare` Runtime changes. A `node` generated repo is byte-identical.
- **Wrangler is removed.** No `package.json`, catalog entry or script of a generated repo names it
  (unless `cf` brings it in transitively). `wrangler.jsonc` becomes a **Cloudflare config**,
  `cloudflare.config.ts`, for `api`, `worker` and `web`.
- **Vite for every App.** `api` and `worker` get a `vite.config.ts` with `@cloudflare/vite-plugin`,
  as `web` has. `cf` picks the Vite bundler from that dependency. Scripts: `dev` = `cf dev`,
  `build` = `cf build`, `deploy` = `cf deploy`, `deploy:dry-run` = `cf deploy --dry-run`,
  `typecheck` = `cf workers types && tsc -p .`. `.cloudflare/` is gitignored; `.wrangler` and
  `worker-configuration.d.ts` are no longer generated.
- **Dev:** `scripts/cloudflare-dev.mjs` stays. `CLOUDFLARE_DEV_REGISTRY_PATH` and
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_<BINDING>` are still honoured, so per-worktree
  isolation is unchanged. Hyperdrive's `dev.connectionString` is not written to the config, because
  the config is committed and cannot be per worktree. The `--inspector-port` flag logic goes; every
  `vite.config.ts` passes `CLOUDFLARE_INSPECTOR_PORT` to `cloudflare({ inspectorPort })`. The
  registry path moves under `.cloudflare/`. `--test-scheduled` has no equivalent; a cron is
  triggered through `/cdn-cgi/local/scheduled`.
- **Tests:** on `cloudflare`, `apps/api` and `apps/worker` are Vitest projects using
  `@cloudflare/vitest-plugin` (`cloudflareTest({ config: true })` in each App's `vitest.config.ts`,
  which Vitest prefers over `vite.config.ts`), so their tests run in workerd against the entry and
  its bindings (`queue()` and `scheduled()` included). Packages, `web` and `scripts` stay on Node,
  and the root config still collects every project. Real Hyperdrive and Queues are still never
  touched: the config sets a placeholder Hyperdrive connection string, because workerd refuses to
  start without one, unless `scripts/cloudflare-dev.mjs` already set it.
- **Guard:** the Wrangler rules of ADR-0005 stay. Mutating `cf` commands are blocked the same way,
  in every invocation form, under every Runtime: `cf deploy` without `--dry-run`,
  `cf auth login|create|logout|delete|activate|deactivate`, `cf workers versions|deployments|delete|triggers|secrets` writes,
  `cf queues` (including consumers, subscriptions and message writes) and `cf hyperdrive` writes,
  `cf previews deploy|delete`. The `deploy` script is still blocked
  only when the contract's Runtime is `cloudflare`. Read-only `cf` commands stay allowed.
  The `cf` list is deliberately a partial list of mutating commands, not a deny-by-default: the other
  resource groups (`kv`, `d1`, `r2`, `dns`, `pages`, `workflows`, `containers`, `builds`, and so on)
  are unguarded. Unknown flags before the verb cannot hide it, and `--dry-run` counts only when it is
  unambiguous. Indirection a static guard cannot read is out of scope: aliases, variables, `echo ... | sh`, a package script named `cf`,
  powershell/cmd wrappers, unquoted Windows backslash paths, and wrappers the shell lexer does not unwrap
  (`timeout`, `nice -n 5`, `sudo -u x`, `env -u FOO`, `env -S`, `stdbuf`, `setsid`, `npx -c`). `cf deploy --help` is blocked (fail-closed).
- **Versions:** `cf`, `@cloudflare/vite-plugin` and `@cloudflare/vitest-plugin` are no longer
  resolved to `latest` at scaffold time. The generator carries one table of exact versions that
  share the same transitive dependencies (today `cf` 1.0.0-rc.7, vite plugin 2.0.0-rc.7, vitest
  plugin 1.10.1, all on one `miniflare` and one `@cloudflare/config`). The table is bumped as a
  set, per release, like `COMPATIBILITY_DATE`. The newest release of each package does not share
  dependencies, which is why `latest` is not used.
- **Keeping one copy:** a step of the e2e job runs `scripts/check-one-copy.mjs` on the installed
  `cloudflare` generated repo. It fails when the lockfile holds two versions of `miniflare`,
  `workerd`, `@cloudflare/config`, `@cloudflare/build-output-utils` or `esbuild`. A unit test
  (`test/cloudflare-one-copy.test.ts`) runs the checker on a synthetic lockfile and proves the
  failing case. It counts only the copies that `cf`, the Vite plugin and the Vitest plugin reach:
  an unrelated tool, such as `drizzle-kit`, pins its own `esbuild`, and that is not a split.
- **Dependabot:** a `cloudflare` generated repo with an App gets a `.github/dependabot.yml` that
  groups the Cloudflare packages so a bump never splits the set. A `node` repo gets no such file;
  its output stays unchanged by design.
- **Generator `cf`:** the generator depends on the same pinned `cf`, so the bindings test imports
  the generated Cloudflare configs instead of parsing text.

## Rejected

- **pnpm `overrides` to force one `miniflare`:** it hides the mismatch and runs an untested pairing.
- **Wrangler bundler for `api` and `worker`:** it keeps Wrangler, and `cf` then needs a second,
  experimental config file.
- **`dev.connectionString` in the config for Hyperdrive:** it cannot differ per worktree.
- **Keeping only the Node Vitest config:** it cannot catch a Node-only API under `nodejs_compat`.

## Consequences

- This is a breaking change to `cloudflare` output (0.6.0). Existing generated repos keep
  Wrangler until regenerated.
- `cf` 1.0 and the Vite plugin 2.0 are release candidates. The pinned set is bumped by hand when
  they go stable.
- Goldens, the bindings test, the guard tests, CI's e2e job and the generated ADR-0004 and ADR-0005
  texts change with this decision.
- The three facts left open were confirmed by running `cf` 1.0.0-rc.7 on a generated repo (see
  Confirmed facts).

## Confirmed facts

Checked with `cf` 1.0.0-rc.7 and `@cloudflare/vite-plugin` 2.0.0-rc.7 on a generated `cloudflare`
repo, with an empty `HOME` and no `CLOUDFLARE_API_TOKEN`.

- **Local state** lives in `.cloudflare/state/v3` next to the `cloudflare.config.ts` of each App
  (`apps/<app>/.cloudflare/state/v3`), shared by `cf dev` and the Vite plugin; `--persist-to`
  moves it. The same `.cloudflare/` holds `types/index.d.ts` and `output/v1/` (the build output).
  The dev registry stays a repo-root path set by `scripts/cloudflare-dev.mjs`:
  `.cloudflare/dev-registry`. Everything is covered by one `.cloudflare` line in `.gitignore`.
  State leaves empty folders (`state/v3/do`), so the generated arch check skips `.cloudflare` in
  repos that have an App; without that, `verify` fails after the first `cf dev`.
- **`cf deploy` builds by itself.** With `.cloudflare/` removed, `cf deploy --dry-run` runs the
  Vite build of the App, then validates the bindings and exits. A separate `cf build` is not
  needed before it; CI still runs `build` first so a build failure and a deploy failure are told
  apart. `--prebuilt` skips the build.
- **`cf workers types` needs no login.** It evaluates `cloudflare.config.ts` and writes
  `.cloudflare/types/index.d.ts` without credentials, so `typecheck` runs in CI and in a fresh
  worktree. `cf deploy --dry-run` needs none either.
- **Other findings.** `cf dev` forwards its arguments to the Vite dev server, so the host flag is
  `--host`, not Wrangler's `--ip`. `workerd` still has an install script, so the generated
  `pnpm-workspace.yaml` keeps its `allowBuilds` entry (written when the catalog holds `cf`).
  `turbo.json` caches `.cloudflare/output/**` next to `dist/**` in repos that have an App, so a
  cached `build` restores the build output; a repo without Apps keeps the Node file.
- **`web` runs on `cf` too.** `cf dev` and `cf build` both work for `web`: they delegate to its
  Vite config, `cf dev` forwards `--host`, `--port` and `--strictPort`, and `cf build` writes the
  same `.cloudflare/output/v1` that `cf deploy` uploads. So on `cloudflare`, `web` has the same
  `dev`, `build`, `deploy` and `deploy:dry-run` scripts as `api` and `worker` (`preview` stays
  `vite preview`), and the e2e job runs `cf build` for every App. `node` output keeps
  `vite`/`vite build`.
- **The Vitest plugin works inside `projects`.** A root `vitest run apps/api apps/worker` starts one
  workerd per project, each with its own `cloudflare.config.ts` and bindings, and both pass; no
  workaround is needed. Each App needs its own `vitest.config.ts`, because a `vite.config.ts` that
  carries the Cloudflare Vite plugin would start a dev server under Vitest. The plugin needs
  `@cloudflare/vitest-plugin/types` in the App's `tsconfig.json` for `cloudflare:test`, and a
  Hyperdrive connection string even though no test reaches the database (the refused connection
  logs one line from workerd). `@cloudflare/vitest-plugin` 1.10.1 pins `miniflare`
  5.20261127.1-beta and `esbuild` 0.28.2, the same as `cf` and the Vite plugin. A lockfile also
  holds older `esbuild` copies pulled in by `drizzle-kit`; they are outside the toolchain.
- **The generator's own `cf`** (a devDependency, used by the bindings test) must equal
  `CLOUDFLARE_VERSIONS.cf`. A test checks it and Dependabot ignores `cf`, so it moves only with
  the table.
