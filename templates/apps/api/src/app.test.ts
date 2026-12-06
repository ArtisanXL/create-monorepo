@if node
import type { Db } from "__SCOPE__/db";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

const downDb = {
  execute: () => Promise.reject(new Error("no connection")),
} as unknown as Db;

describe("api", () => {
  const app = createApp({ db: downDb });

  it("reports degraded when the DB is unreachable", async () => {
    const res = await app.request("/api/health");
    expect(await res.json()).toEqual({ status: "degraded", db: "down" });
  });

  it("formats a price", async () => {
    const res = await app.request("/api/format-price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: "123456", currency: "USD", locale: "en-US" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ formatted: "$1,234.56" });
  });

  it("rejects invalid input via the contracts schema", async () => {
    const res = await app.request("/api/format-price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: "12.5", currency: "USD" }),
    });
    expect(res.status).toBe(400);
  });

  it("answers 400, not 500, for a malformed currency or locale", async () => {
    for (const body of [
      { amount: "1", currency: "US1" },
      { amount: "1", currency: "USD", locale: "not a locale" },
    ]) {
      const res = await app.request("/api/format-price", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });
});
@endif
@if cloudflare
import { exports } from "cloudflare:workers";
import { ping } from "__SCOPE__/db";
import { describe, expect, it, vi } from "vitest";

// The entry builds a real client from the Hyperdrive string, but no test may depend on a TCP
// connect (a sandbox can drop packets instead of refusing them), so the ping is replaced.
vi.mock("__SCOPE__/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("__SCOPE__/db")>()),
  ping: vi.fn(),
}));

const post = (body: unknown) =>
  exports.default.fetch("http://api.test/api/format-price", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("api", () => {
  it("reports ok when the DB answers", async () => {
    vi.mocked(ping).mockResolvedValueOnce(undefined as never);
    const res = await exports.default.fetch("http://api.test/api/health");
    expect(await res.json()).toEqual({ status: "ok", db: "up" });
  });

  it("reports degraded when the DB is unreachable", async () => {
    vi.mocked(ping).mockRejectedValueOnce(new Error("no connection"));
    const res = await exports.default.fetch("http://api.test/api/health");
    expect(await res.json()).toEqual({ status: "degraded", db: "down" });
  });

  it("formats a price", async () => {
    const res = await post({ amount: "123456", currency: "USD", locale: "en-US" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ formatted: "$1,234.56" });
  });

  it("rejects invalid input via the contracts schema", async () => {
    expect((await post({ amount: "12.5", currency: "USD" })).status).toBe(400);
  });

  it("answers 400, not 500, for a malformed currency or locale", async () => {
    for (const body of [
      { amount: "1", currency: "US1" },
      { amount: "1", currency: "USD", locale: "not a locale" },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
  });
});
@endif
