/** The built-in Components, the Selection the user makes, and the Closure that gets generated. */

export const APP_NAMES = ["api", "web", "worker"] as const;
export const PACKAGE_NAMES = ["domain", "contracts", "db", "core"] as const;
export const COMPONENT_NAMES = [...APP_NAMES, ...PACKAGE_NAMES] as const;

export type AppName = (typeof APP_NAMES)[number];
export type PackageName = (typeof PACKAGE_NAMES)[number];
export type ComponentName = (typeof COMPONENT_NAMES)[number];

export const isAppName = (s: string): s is AppName => (APP_NAMES as readonly string[]).includes(s);
export const isPackageName = (s: string): s is PackageName =>
  (PACKAGE_NAMES as readonly string[]).includes(s);
export const isComponentName = (s: string): s is ComponentName =>
  (COMPONENT_NAMES as readonly string[]).includes(s);

/** The Components each Component forces into the Closure (ADR-0001 directions, as generated). */
const REQUIRES: Readonly<Record<ComponentName, readonly ComponentName[]>> = {
  domain: [],
  contracts: [],
  db: ["domain"],
  core: ["domain", "contracts", "db"],
  api: ["core"],
  worker: ["core"],
  // Standalone `web` needs nothing. The connected form only exists when `api` is in the Closure,
  // and `api` already pulls in everything the connected form uses.
  web: [],
};

/** What the user asked for: chosen Apps plus extra Packages. */
export interface Selection {
  apps: readonly AppName[];
  packages: readonly PackageName[];
}

/** Every Component. */
export const FULL_SELECTION: Selection = { apps: APP_NAMES, packages: PACKAGE_NAMES };

/** The Selection plus everything it depends on, transitively; in `COMPONENT_NAMES` order. */
export type Closure = ReadonlySet<ComponentName>;

export function closureOf(selection: Selection): Closure {
  const seen = new Set<ComponentName>();
  const visit = (name: ComponentName) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const dep of REQUIRES[name]) visit(dep);
  };
  for (const name of [...selection.apps, ...selection.packages]) visit(name);
  return new Set(COMPONENT_NAMES.filter((n) => seen.has(n)));
}

export const FULL_CLOSURE: Closure = closureOf(FULL_SELECTION);

/** The Runtime a generated repo targets (ADR-0005). */
export const RUNTIMES = ["node", "cloudflare"] as const;
export type Runtime = (typeof RUNTIMES)[number];
export const DEFAULT_RUNTIME: Runtime = "node";
export const isRuntime = (s: string): s is Runtime => (RUNTIMES as readonly string[]).includes(s);

/**
 * The `compatibilityDate` written into every `cloudflare.config.ts`. A constant of the generator,
 * bumped per release: not the scaffold date, so goldens stay deterministic and a generated repo
 * never gets a date newer than the workerd its install resolves.
 */
export const COMPATIBILITY_DATE = "2026-11-01";

/**
 * Exact versions of the Cloudflare toolchain packages (ADR-0008). They share one `miniflare`,
 * `workerd` and `@cloudflare/config`, which the newest release of each package does not, so they
 * are never resolved to `latest`. Bumped as a set, per release, like `COMPATIBILITY_DATE`.
 */
export const CLOUDFLARE_VERSIONS: Readonly<Record<string, string>> = {
  cf: "1.0.0-rc.7",
  "@cloudflare/vite-plugin": "2.0.0-rc.7",
  "@cloudflare/vitest-plugin": "1.10.1",
};

/** The pinned version of a Cloudflare toolchain package, `undefined` for any other package. */
export const cloudflareVersionOf = (pkg: string): string | undefined =>
  Object.hasOwn(CLOUDFLARE_VERSIONS, pkg) ? CLOUDFLARE_VERSIONS[pkg] : undefined;

/**
 * The folders the generated arch check does not enter below a Component. `cf` keeps local state
 * (with empty folders), types and build output in `.cloudflare/` of each App, so a Cloudflare
 * repo with an App skips it.
 */
export function archSkippedFolders({ closure, runtime }: ResolutionContext): string[] {
  const hasApp = APP_NAMES.some((a) => closure.has(a));
  return [
    "node_modules",
    "dist",
    ".turbo",
    ...(runtime === "cloudflare" && hasApp ? [".cloudflare"] : []),
  ];
}

/** The Hyperdrive binding name in every Cloudflare config, the entry and `loadEnv`. */
export const HYPERDRIVE_BINDING = "HYPERDRIVE";

/** What block resolution, file inclusion and ownership checks read: the Closure and the Runtime. */
export interface ResolutionContext {
  closure: Closure;
  runtime: Runtime;
}

export const contextOf = (
  selection: Selection,
  runtime: Runtime = DEFAULT_RUNTIME,
): ResolutionContext => ({ closure: closureOf(selection), runtime });

export const FULL_CONTEXT: ResolutionContext = { closure: FULL_CLOSURE, runtime: DEFAULT_RUNTIME };

/** Components outside the Closure, which become `deferred`. */
export const absentFrom = (closure: Closure): ComponentName[] =>
  COMPONENT_NAMES.filter((n) => !closure.has(n));

/** The Selection that reproduces exactly `closure` (used to re-read a generated repo). */
export function selectionOf(closure: Closure): Selection {
  return {
    apps: APP_NAMES.filter((n) => closure.has(n)),
    packages: PACKAGE_NAMES.filter((n) => closure.has(n)),
  };
}

export const sameClosure = (a: Closure, b: Closure): boolean =>
  a.size === b.size && [...a].every((n) => b.has(n));

/** Template files that only exist with a Component other than the one whose folder holds them. */
const OWNED_FILES: Readonly<Record<string, ComponentName>> = {
  "apps/web/src/lib/api.ts": "api",
  "apps/web/src/worker.ts": "api",
  "compose.yaml": "db",
  ".worktreeinclude": "db",
  "scripts/worktree.mjs": "db",
  "scripts/worktree-lib.mjs": "db",
  "scripts/worktree-lib.test.mjs": "db",
  "docs/adr/0003-job-queue-pg-boss.md": "worker",
  "docs/adr/0003-job-queue-cloudflare-queues.md": "worker",
  "docs/adr/0004-worktree-isolation.md": "db",
};

/**
 * Template files that exist when any one of these Components is in the Closure: the dev wrapper
 * serves every App that runs on `cf dev`.
 */
const OWNED_BY_ANY: Readonly<Record<string, readonly ComponentName[]>> = {
  "scripts/cloudflare-dev.mjs": ["api", "worker"],
  "scripts/cloudflare-dev.test.mjs": ["api", "worker"],
};

/** Components a generated path needs in the Closure; empty for files every repo gets. */
export function componentsNeededBy(dest: string): ComponentName[] {
  const needed: ComponentName[] = [];
  const [top, name] = dest.split("/");
  if ((top === "apps" || top === "packages") && name && isComponentName(name)) needed.push(name);
  const owner = OWNED_FILES[dest];
  if (owner) needed.push(owner);
  return needed;
}

/**
 * Template files that exist under one Runtime only (ADR-0005). With the Component ownership
 * above, no path has two writers.
 */
export const RUNTIME_OWNED_FILES: Readonly<Record<string, Runtime>> = {
  "apps/api/cloudflare.config.ts": "cloudflare",
  "apps/api/vite.config.ts": "cloudflare",
  "apps/api/src/cloudflare.ts": "cloudflare",
  "apps/api/src/server.ts": "node",
  "apps/api/tsdown.config.ts": "node",
  "apps/web/cloudflare.config.ts": "cloudflare",
  "apps/web/src/worker.ts": "cloudflare",
  "apps/api/.dev.vars.example": "cloudflare",
  "apps/api/vitest.config.ts": "cloudflare",
  "apps/worker/cloudflare.config.ts": "cloudflare",
  "apps/worker/vitest.config.ts": "cloudflare",
  "apps/worker/src/cloudflare.test.ts": "cloudflare",
  "apps/worker/vite.config.ts": "cloudflare",
  "apps/worker/src/cloudflare.ts": "cloudflare",
  "apps/worker/src/worker.ts": "node",
  "apps/worker/tsdown.config.ts": "node",
  "apps/worker/.dev.vars.example": "cloudflare",
  "docs/adr/0003-job-queue-pg-boss.md": "node",
  "docs/adr/0003-job-queue-cloudflare-queues.md": "cloudflare",
  "scripts/cloudflare-dev.mjs": "cloudflare",
  "scripts/cloudflare-dev.test.mjs": "cloudflare",
  "docs/adr/0005-runtime-cloudflare-workers.md": "cloudflare",
  ".github/dependabot.yml": "cloudflare",
};

/**
 * The job-queue ADR file by Runtime (ADR-0005): ADR-0003 keeps its number, the name follows the
 * queue. `architecture.json` points `apps/worker` at the file of the Runtime.
 */
export const JOB_QUEUE_ADR: Readonly<Record<Runtime, string>> = {
  node: "docs/adr/0003-job-queue-pg-boss.md",
  cloudflare: "docs/adr/0003-job-queue-cloudflare-queues.md",
};

/** Runtime-owned docs that describe the Apps, so they are not written without any App. */
const NEEDS_AN_APP: ReadonlySet<string> = new Set([
  "docs/adr/0005-runtime-cloudflare-workers.md",
  ".github/dependabot.yml",
]);

export const isGenerated = (
  dest: string,
  { closure, runtime }: ResolutionContext,
  runtimeOwned: Readonly<Record<string, Runtime>> = RUNTIME_OWNED_FILES,
): boolean =>
  componentsNeededBy(dest).every((c) => closure.has(c)) &&
  (OWNED_BY_ANY[dest]?.some((c) => closure.has(c)) ?? true) &&
  (!NEEDS_AN_APP.has(dest) || APP_NAMES.some((a) => closure.has(a))) &&
  (runtimeOwned[dest] ?? runtime) === runtime;
