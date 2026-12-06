import { readdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { COMPATIBILITY_DATE, HYPERDRIVE_BINDING, type Selection } from "../src/components.ts";
import { scaffoldFixture } from "./support/fixture.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((c) => c()));
});

type Trigger = { type: string; schedule?: string; name?: string };
type Binding = { type: string; name?: string; worker?: string };
interface Config {
  worker: {
    name: string;
    entrypoint?: string;
    compatibilityDate: string;
    compatibilityFlags?: string[];
    triggers?: Trigger[];
    env?: Record<string, Binding>;
  };
}

/** The generator's own `cf` (a pinned devDependency) resolves `cf/config` for the generated files. */
const GENERATOR_MODULES = join(import.meta.dirname, "..", "node_modules");

/**
 * Imports every generated Cloudflare config, so the bindings are read as evaluated by `cf`, not
 * parsed from text. `cf deploy --dry-run` accepts mismatched names, so this reads the configs together.
 */
async function cloudflareRepo(selection: Selection, dbPrefix?: string) {
  const { dir, cleanup } = await scaffoldFixture({
    selection,
    runtime: "cloudflare",
    ...(dbPrefix ? { dbPrefix } : {}),
  });
  cleanups.push(cleanup);
  await symlink(GENERATOR_MODULES, join(dir, "node_modules"), "junction");
  const read = (rel: string) => readFile(join(dir, rel), "utf8");
  const configs: Record<string, Config> = {};
  for (const app of await readdir(join(dir, "apps"))) {
    const file = join(dir, "apps", app, "cloudflare.config.ts");
    if (!(await read(`apps/${app}/cloudflare.config.ts`).catch(() => undefined))) continue;
    configs[app] = (await import(pathToFileURL(file).href)).default;
  }
  return { read, configs };
}

const bindingsOf = (config: Config | undefined, type: string): [string, Binding][] =>
  Object.entries(config?.worker.env ?? {}).filter(([, b]) => b.type === type);
const triggersOf = (config: Config | undefined, type: string): Trigger[] =>
  (config?.worker.triggers ?? []).filter((t) => t.type === type);

const WORKERS: Selection = { apps: ["api", "worker"], packages: [] };

describe("Cloudflare binding consistency", () => {
  it("gives every config the generator's compatibility date and nodejs_compat", async () => {
    const { configs } = await cloudflareRepo(WORKERS);
    expect(Object.keys(configs).sort()).toEqual(["api", "worker"]);
    for (const [app, config] of Object.entries(configs)) {
      expect(config.worker.compatibilityDate, app).toBe(COMPATIBILITY_DATE);
      expect(config.worker.compatibilityFlags, app).toContain("nodejs_compat");
    }
  });

  it("names the Hyperdrive binding the same in every config, entry and env", async () => {
    const { configs, read } = await cloudflareRepo(WORKERS);
    for (const [app, config] of Object.entries(configs)) {
      expect(
        bindingsOf(config, "hyperdrive").map(([name]) => name),
        app,
      ).toEqual([HYPERDRIVE_BINDING]);
      expect(await read(`apps/${app}/src/env.ts`), app).toContain(HYPERDRIVE_BINDING);
      expect(await read(`apps/${app}/src/cloudflare.ts`), app).toContain(
        `${HYPERDRIVE_BINDING}.connectionString`,
      );
    }
    expect(await read("scripts/cloudflare-dev.mjs")).toContain(`"${HYPERDRIVE_BINDING}"`);
  });

  it("matches the queue producer and consumer names, and reads the producer binding it declares", async () => {
    const { configs, read } = await cloudflareRepo(WORKERS);
    const producers = bindingsOf(configs.worker, "queue");
    const consumers = triggersOf(configs.worker, "queue");
    expect(producers).toHaveLength(1);
    expect(consumers).toHaveLength(1);
    const [binding, producer] = producers[0] as [string, Binding];
    expect(consumers[0]?.name).toBe(producer.name);
    expect(producer.name).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(await read("apps/worker/src/env.ts")).toContain(binding);
    expect(await read("apps/worker/src/cloudflare.ts")).toContain(`env.${binding}.`);
    // The api never produces or consumes, matching node.
    expect(bindingsOf(configs.api, "queue")).toEqual([]);
    expect(triggersOf(configs.api, "queue")).toEqual([]);
  });

  it("schedules a cron for every job that has one, and only those", async () => {
    const { configs, read } = await cloudflareRepo(WORKERS);
    const job = await read("apps/worker/src/jobs/healthcheck.ts");
    const crons = [...job.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]).sort();
    expect(crons.length).toBeGreaterThan(0);
    expect(
      triggersOf(configs.worker, "scheduled")
        .map((t) => t.schedule)
        .sort(),
    ).toEqual(crons);
  });

  it("binds web to the api Worker by name, and keeps Worker and queue names free of underscores, for a prefix with one", async () => {
    const { configs } = await cloudflareRepo(
      { apps: ["api", "web", "worker"], packages: [] },
      "my_app",
    );
    expect(configs.api?.worker.name).toBe("my-app-api");
    const services = bindingsOf(configs.web, "worker").map(([, b]) => b.worker);
    expect(services).toEqual([configs.api?.worker.name]);
    const names = [
      configs.api?.worker.name,
      configs.web?.worker.name,
      configs.worker?.worker.name,
      ...services,
      ...bindingsOf(configs.worker, "queue").map(([, b]) => b.name),
      ...triggersOf(configs.worker, "queue").map((t) => t.name),
    ];
    expect(names.filter(Boolean)).toHaveLength(6);
    for (const name of names) expect(name, String(name)).toMatch(/^my-app-[a-z-]+$/);
    expect(
      new Set([configs.api?.worker.name, configs.web?.worker.name, configs.worker?.worker.name])
        .size,
    ).toBe(3);
  });

  it("runs the api and web dev servers of one worktree through the same registry wrapper", async () => {
    const { read } = await cloudflareRepo({ apps: ["api", "web"], packages: [] });
    const paseo = JSON.parse(await read("paseo.json"));
    const commands: string[] =
      JSON.stringify(paseo).match(/node scripts\/cloudflare-dev\.mjs -- [^"]+/g) ?? [];
    expect(commands.some((c) => c.includes("@acme/api dev"))).toBe(true);
    expect(commands.some((c) => c.includes("@acme/web dev"))).toBe(true);
  });

  it("gives every Worker its own debugger port, so three started at once never probe the same one", async () => {
    const { read } = await cloudflareRepo({ apps: ["api", "web", "worker"], packages: [] });
    // The Vite plugin probes for a free port from 9229 when none is set; started together the
    // Workers pick the same one and the loser dies with "Address already in use".
    const ports: number[] = [];
    for (const app of ["api", "worker", "web"]) {
      const vite = await read(`apps/${app}/vite.config.ts`);
      expect(vite, app).toContain("CLOUDFLARE_INSPECTOR_PORT");
      expect(vite, app).toContain("inspectorPort })");
      ports.push(Number(vite.match(/\|\| (\d+);/)?.[1]));
    }
    for (const port of ports) expect(port).toBeGreaterThan(9229);
    expect(new Set(ports).size).toBe(3);
  });
});
