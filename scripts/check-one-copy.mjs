#!/usr/bin/env node
// Fails when the lockfile of a generated `cloudflare` repo holds more than one version of a
// package that `cf`, `@cloudflare/vite-plugin` and `@cloudflare/vitest-plugin` must share
// (ADR-0008). Only what those three reach is checked, so an unrelated tool that pins its own
// `esbuild` (drizzle-kit, say) is not a failure.
//
//   node scripts/check-one-copy.mjs <generated repo>
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const TOOLCHAIN_ROOTS = ["cf", "@cloudflare/vite-plugin", "@cloudflare/vitest-plugin"];
export const SHARED_PACKAGES = [
  "miniflare",
  "workerd",
  "@cloudflare/config",
  "@cloudflare/build-output-utils",
  "esbuild",
];

const unquote = (s) => s.trim().replace(/^'(.*)'$/, "$1");
const withoutPeers = (version) => version.replace(/\(.*$/, "");

/** `name@1.2.3(peer)` -> `{ name, version }`. A scoped name starts with `@`. */
function splitKey(key) {
  const at = key.indexOf("@", 1);
  return { name: key.slice(0, at), version: key.slice(at + 1) };
}

/**
 * Reads the two sections of a pnpm lockfile (v9) that the check needs. A line scanner is enough:
 * the file is machine-written with fixed indentation, and the generator has no YAML dependency.
 * @returns {{ rootKeys: string[], edges: Map<string, string[]> }}
 */
function readLockfile(text) {
  // Layout assumed: pnpm lockfileVersion '9.0' (importers/snapshots, fixed indentation).
  const versions = [...text.matchAll(/^lockfileVersion: '?([^'\s]+)'?$/gm)].map((m) => m[1]);
  if (!versions.includes("9.0")) {
    throw new Error(
      `unsupported pnpm lockfileVersion ${versions.join(", ") || "(none)"}; this check reads 9.0`,
    );
  }
  const rootKeys = [];
  const edges = new Map();
  let section = "";
  let importerField = false;
  let dep = null; // the importer dependency whose `version:` line comes next
  let snapshot = null;
  let snapshotField = false;
  for (const line of text.split("\n")) {
    if (line === "---") section = "";
    else if (/^\S/.test(line)) section = line.replace(/:.*$/, "");
    if (section === "importers") {
      const indent = line.length - line.trimStart().length;
      if (indent === 4)
        importerField = /^\s+(dependencies|devDependencies|optionalDependencies):/.test(line);
      else if (indent === 6 && importerField) dep = unquote(line.trim().replace(/:$/, ""));
      else if (indent === 8 && dep && line.trim().startsWith("version:")) {
        if (TOOLCHAIN_ROOTS.includes(dep)) {
          rootKeys.push(`${dep}@${unquote(line.trim().slice("version:".length))}`);
        }
        dep = null;
      }
    } else if (section === "snapshots") {
      const indent = line.length - line.trimStart().length;
      if (indent === 2 && line.trim()) {
        snapshot = unquote(line.trim().replace(/:$/, ""));
        edges.set(snapshot, []);
        snapshotField = false;
      } else if (indent === 4) {
        snapshotField = /^\s+(dependencies|optionalDependencies):/.test(line);
      } else if (indent === 6 && snapshot && snapshotField) {
        const [name, ...rest] = line.trim().split(": ");
        edges.get(snapshot).push(`${unquote(name)}@${unquote(rest.join(": "))}`);
      }
    }
  }
  return { rootKeys, edges };
}

/**
 * The shared packages that the Cloudflare toolchain reaches in more than one version.
 * @param {string} lockfileText the text of `pnpm-lock.yaml`
 * @returns {Record<string, string[]>} package name -> its versions, only for names with two or more
 */
export function findSplitCopies(lockfileText) {
  const { rootKeys, edges } = readLockfile(lockfileText);
  const seen = new Set();
  const stack = [...rootKeys];
  while (stack.length > 0) {
    const key = stack.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(...(edges.get(key) ?? []));
  }
  const versions = new Map();
  for (const key of seen) {
    const { name, version } = splitKey(key);
    if (!SHARED_PACKAGES.includes(name)) continue;
    versions.set(name, (versions.get(name) ?? new Set()).add(withoutPeers(version)));
  }
  return Object.fromEntries(
    [...versions].filter(([, v]) => v.size > 1).map(([name, v]) => [name, [...v].sort()]),
  );
}

/** True when the lockfile reaches at least one toolchain root: a check that saw nothing is no proof. */
export const reachesToolchain = (lockfileText) => readLockfile(lockfileText).rootKeys.length > 0;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("usage: node scripts/check-one-copy.mjs <generated repo>");
    process.exit(2);
  }
  const text = readFileSync(join(dir, "pnpm-lock.yaml"), "utf8");
  if (!reachesToolchain(text)) {
    console.error(`${dir}/pnpm-lock.yaml does not reference ${TOOLCHAIN_ROOTS.join(", ")}`);
    process.exit(2);
  }
  const split = findSplitCopies(text);
  for (const [name, versions] of Object.entries(split)) {
    console.error(
      `${name} has ${versions.length} versions in the lockfile: ${versions.join(", ")}`,
    );
  }
  if (Object.keys(split).length > 0) process.exit(1);
  console.log(`one copy of ${SHARED_PACKAGES.join(", ")}`);
}
