import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLOUDFLARE_VERSIONS, FULL_CONTEXT, isGenerated } from "../src/components.ts";
import { createPnpmAdapter } from "../src/pm/pnpm.ts";
import { type Deps, type Options, scaffold } from "../src/scaffold.ts";
import { listTemplateFiles } from "../src/templates.ts";

let dir: string;
let resolved: string[];
let commands: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "scaffold-test-"));
  resolved = [];
  commands = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const options = (over: Partial<Options> = {}): Options => ({
  target: dir,
  scope: "@acme",
  dbPrefix: "acme",
  install: false,
  nodeMajor: 24,
  ...over,
});

const deps = (over: Partial<Deps> = {}): Deps => ({
  resolveVersion: async (pkg) => {
    resolved.push(pkg);
    return "1.2.3";
  },
  run: async (cmd, args) => {
    commands.push([cmd, ...args].join(" "));
    return { code: 0 };
  },
  pm: createPnpmAdapter(async () => "9.9.9"),
  ...over,
});

async function listFiles(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
    if (e.name === ".git") continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(root, p)));
    else out.push(p);
  }
  return out.sort();
}

describe("scaffold: fresh run", () => {
  it.skipIf(process.platform === "win32")("makes every shebang template executable", async () => {
    await scaffold(options(), deps());
    const executable = (await listTemplateFiles()).filter((f) => f.executable);
    expect(executable.length).toBeGreaterThan(0);
    for (const f of executable) {
      expect((await stat(join(dir, f.dest))).mode & 0o111, f.dest).not.toBe(0);
    }
  });

  it("writes the root files with placeholders filled", async () => {
    const result = await scaffold(options(), deps());

    const expected = [
      ...(await listTemplateFiles())
        .map((f) => f.dest)
        .filter((dest) => isGenerated(dest, FULL_CONTEXT)),
      "pnpm-workspace.yaml",
      "CLAUDE.md",
    ].sort();
    expect(result.written.slice().sort()).toEqual(expected);
    expect(result.skipped).toEqual([]);
    expect(await listFiles(dir)).toEqual(result.written.sort());

    for (const f of result.written) {
      expect(await readFile(join(dir, f), "utf8")).not.toMatch(/__[A-Z_]+__/);
    }
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    expect(pkg.name).toBe("@acme/root");
    expect(pkg.engines.node).toBe(">=24");
    expect(pkg.packageManager).toBe("pnpm@9.9.9");
    expect(pkg.scripts["db:migrate"]).toBe("pnpm --filter @acme/db migrate");
    expect(await readFile(join(dir, ".nvmrc"), "utf8")).toBe("24\n");
  });

  it("writes the packages and apps with scope and db prefix filled", async () => {
    const result = await scaffold(options(), deps());
    for (const f of [
      "packages/domain/src/money/money.ts",
      "packages/contracts/src/index.ts",
      "packages/db/src/index.ts",
      "packages/core/src/index.ts",
      "apps/api/src/app.ts",
      "apps/worker/src/worker.ts",
      "apps/web/src/main.tsx",
    ]) {
      expect(result.written).toContain(f);
    }
    const api = JSON.parse(await readFile(join(dir, "apps/api/package.json"), "utf8"));
    expect(api.name).toBe("@acme/api");
    expect(await readFile(join(dir, "apps/api/tsdown.config.ts"), "utf8")).toContain(
      "noExternal: [/^@acme\\//]",
    );
  });

  it("maps resolved versions to ranges in the catalog", async () => {
    await scaffold(options(), deps());
    const yaml = await readFile(join(dir, "pnpm-workspace.yaml"), "utf8");
    expect(yaml).toContain('  "typescript": "~1.2.3"\n');
    expect(yaml).toContain('  "@biomejs/biome": "^1.2.3"\n');
    expect(yaml).toContain('  "@hono/zod-validator": "^1.2.3"\n');
    expect(yaml).toContain('  "@types/node": "^24"\n');
    expect(yaml).toContain("catalogMode: strict");
    expect(yaml).toContain("allowBuilds:\n  esbuild: true\n");
    expect(resolved).not.toContain("@types/node");
  });

  it("initialises git when the target is not a repository", async () => {
    await scaffold(options(), deps());
    expect(commands).toContain("git init -q -b main");
  });

  it("initialises git in a target nested inside another repository", async () => {
    await mkdir(join(dir, ".git"));
    const sub = join(dir, "sub");
    const cwds: string[] = [];
    await scaffold(
      options({ target: sub }),
      deps({
        run: async (cmd, args, cwd) => {
          if (cmd === "git" && args[0] === "init") cwds.push(cwd);
          return { code: 0 };
        },
      }),
    );
    expect(cwds).toEqual([sub]);
  });

  it("does not re-initialise a target that has its own .git", async () => {
    await mkdir(join(dir, ".git"));
    await scaffold(options(), deps());
    expect(commands.some((c) => c.startsWith("git init"))).toBe(false);
  });

  it("still succeeds when the git binary is missing", async () => {
    const run: Deps["run"] = async (cmd) => {
      if (cmd === "git") throw new Error("spawn git ENOENT");
      return { code: 0 };
    };
    await expect(scaffold(options(), deps({ run }))).resolves.toBeDefined();
  });

  it("writes a scope with regex and replacement characters literally and escaped", async () => {
    await scaffold(options({ scope: "@a.b$&" }), deps());
    const tsdown = await readFile(join(dir, "apps/api/tsdown.config.ts"), "utf8");
    expect(tsdown).toContain("noExternal: [/^@a\\.b\\$&\\//]");
    const pkg = JSON.parse(await readFile(join(dir, "apps/api/package.json"), "utf8"));
    expect(pkg.name).toBe("@a.b$&/api");
  });

  it("makes no install or verify calls with install off", async () => {
    await scaffold(options({ install: false }), deps());
    expect(commands.filter((c) => c.startsWith("pnpm"))).toEqual([]);
  });

  it("runs install, format of written files, then verify with install on", async () => {
    const result = await scaffold(options({ install: true }), deps());
    const pnpmCalls = commands.filter((c) => c.startsWith("pnpm"));
    expect(pnpmCalls).toEqual([
      "pnpm install",
      `pnpm exec biome check --write --files-ignore-unknown=true --no-errors-on-unmatched ${result.written.join(" ")}`,
      "pnpm verify",
    ]);
  });
});

describe("scaffold: re-run", () => {
  it("writes nothing, skips every file and does not resolve versions", async () => {
    await scaffold(options(), deps());
    const all = await listFiles(dir);
    const before = await Promise.all(all.map((f) => readFile(join(dir, f), "utf8")));
    resolved.length = 0;

    const result = await scaffold(options(), deps());

    expect(result.written).toEqual([]);
    expect(result.skipped.sort()).toEqual(all);
    expect(resolved).toEqual([]);
    const after = await Promise.all(all.map((f) => readFile(join(dir, f), "utf8")));
    expect(after).toEqual(before);
  });

  it("never overwrites an existing file", async () => {
    await writeFile(join(dir, "turbo.json"), "mine\n");
    const result = await scaffold(options(), deps());
    expect(result.skipped).toEqual(["turbo.json"]);
    expect(await readFile(join(dir, "turbo.json"), "utf8")).toBe("mine\n");
  });
});

describe("scaffold: registry failure", () => {
  it("aborts with an error and writes zero files", async () => {
    await mkdir(join(dir, "sub"));
    const failing = deps({
      resolveVersion: async (pkg) => {
        if (pkg === "turbo") throw new Error("registry down");
        return "1.0.0";
      },
    });
    await expect(scaffold(options({ target: join(dir, "sub") }), failing)).rejects.toThrow(
      /registry down/,
    );
    expect(await listFiles(join(dir, "sub"))).toEqual([]);
  });
});

describe("scaffold: Cloudflare toolchain versions (ADR-0008)", () => {
  it("pins cf and the Vite plugin from the generator's table, not the registry", async () => {
    await scaffold(options({ runtime: "cloudflare" }), deps());
    expect(resolved).not.toContain("cf");
    expect(resolved).not.toContain("@cloudflare/vite-plugin");
    expect(resolved).toContain("vite");
    const ws = await readFile(join(dir, "pnpm-workspace.yaml"), "utf8");
    expect(ws).toContain(`"cf": "${CLOUDFLARE_VERSIONS.cf}"`);
    expect(ws).toContain(
      `"@cloudflare/vite-plugin": "${CLOUDFLARE_VERSIONS["@cloudflare/vite-plugin"]}"`,
    );
    expect(ws).toContain('"vite": "^1.2.3"');
  });
});
