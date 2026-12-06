import { describe, expect, it } from "vitest";
import { findSplitCopies, reachesToolchain } from "../scripts/check-one-copy.mjs";

/** The shape of a generated pnpm lockfile, cut down to the Cloudflare toolchain. */
const lockfile = (extra: { miniflareOfVitestPlugin?: string; otherEsbuild?: boolean } = {}) => `---
lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      vitest:
        specifier: 'catalog:'
        version: 5.1.2

  apps/api:
    devDependencies:
      '@cloudflare/vitest-plugin':
        specifier: 'catalog:'
        version: 1.10.1(vitest@5.1.2)
      cf:
        specifier: 'catalog:'
        version: 1.0.0-rc.7
${
  extra.otherEsbuild
    ? `      drizzle-kit:
        specifier: 'catalog:'
        version: 0.31.11
`
    : ""
}
snapshots:

  '@cloudflare/config@1.0.0-rc.5': {}

  '@cloudflare/vitest-plugin@1.10.1(vitest@5.1.2)':
    dependencies:
      esbuild: 0.28.2
      miniflare: ${extra.miniflareOfVitestPlugin ?? "5.20261127.1-beta"}
      vitest: 5.1.2

  cf@1.0.0-rc.7:
    dependencies:
      '@cloudflare/config': 1.0.0-rc.5
      miniflare: 5.20261127.1-beta(@types/node@26.6.11)
    optionalDependencies:
      workerd: 1.20261127.1

  drizzle-kit@0.31.11:
    dependencies:
      esbuild: 0.25.12

  esbuild@0.25.12: {}

  esbuild@0.28.2: {}

  miniflare@5.20261127.1-beta:
    dependencies:
      workerd: 1.20261127.1

  miniflare@5.20261127.1-beta(@types/node@26.6.11):
    dependencies:
      workerd: 1.20261127.1

  miniflare@5.20261201.0:
    dependencies:
      workerd: 1.20261201.0

  vitest@5.1.2: {}

  workerd@1.20261127.1: {}

  workerd@1.20261201.0: {}
`;

describe("one copy of the Cloudflare toolchain's shared dependencies", () => {
  it("passes when cf and the Vitest plugin resolve one miniflare, workerd, config and esbuild", () => {
    expect(findSplitCopies(lockfile())).toEqual({});
  });

  it("fails when a second miniflare (and its workerd) is introduced", () => {
    expect(findSplitCopies(lockfile({ miniflareOfVitestPlugin: "5.20261201.0" }))).toEqual({
      miniflare: ["5.20261127.1-beta", "5.20261201.0"],
      workerd: ["1.20261127.1", "1.20261201.0"],
    });
  });

  it("does not count peer-dependency suffixes as another version", () => {
    // cf reaches `miniflare@…(@types/node…)`, the Vitest plugin the bare key: one version.
    expect(findSplitCopies(lockfile()).miniflare).toBeUndefined();
  });

  it("ignores a copy that only an unrelated tool reaches", () => {
    // `esbuild@0.25.12` belongs to drizzle-kit, which the toolchain does not depend on.
    expect(findSplitCopies(lockfile({ otherEsbuild: true }))).toEqual({});
  });

  it("recognises a lockfile without the toolchain, so an empty result is not read as a pass", () => {
    expect(reachesToolchain(lockfile())).toBe(true);
    expect(reachesToolchain("lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n")).toBe(false);
  });

  it("refuses a lockfile layout it does not know instead of under-walking it", () => {
    const v10 = lockfile().replace("lockfileVersion: '9.0'", "lockfileVersion: '10.0'");
    expect(() => findSplitCopies(v10)).toThrow(/lockfileVersion 10\.0/);
  });
});
