import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  getQueueResult,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./cloudflare.ts";
import type { JobMessage } from "./env.ts";
import { healthcheck } from "./jobs/healthcheck.ts";

const message = (id: string, job: string) => ({
  id,
  timestamp: 0,
  attempts: 1,
  body: { job } satisfies JobMessage,
});

afterEach(() => vi.restoreAllMocks());

describe("scheduled()", () => {
  it("enqueues one message for each job whose cron fired", async () => {
    const send = vi.spyOn(env.JOBS, "sendBatch").mockResolvedValue(undefined);
    await worker.scheduled(createScheduledController({ cron: "*/5 * * * *" }), env);
    expect(send).toHaveBeenCalledWith([{ body: { job: "healthcheck" } }]);
  });

  it("enqueues nothing for a cron no job has", async () => {
    const send = vi.spyOn(env.JOBS, "sendBatch").mockResolvedValue(undefined);
    await worker.scheduled(createScheduledController({ cron: "0 0 1 1 *" }), env);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("queue()", () => {
  it("acks a message whose job runs", async () => {
    // The Hyperdrive string points nowhere; the healthcheck reports `down` instead of throwing.
    const batch = createMessageBatch("jobs", [message("m1", "healthcheck")]);
    const ctx = createExecutionContext();
    await worker.queue(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m1"]);
    expect(result.retryMessages).toEqual([]);
  });

  it("retries a message whose job throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(healthcheck, "handle").mockRejectedValue(new Error("boom"));
    const batch = createMessageBatch("jobs", [message("m1", "healthcheck")]);
    const ctx = createExecutionContext();
    await worker.queue(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.retryMessages).toEqual([{ msgId: "m1" }]);
    expect(result.explicitAcks).toEqual([]);
  });

  it("acks, and does not retry, a message for an unknown job", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const batch = createMessageBatch("jobs", [message("m1", "no-such-job")]);
    const ctx = createExecutionContext();
    await worker.queue(batch, env, ctx);
    const result = await getQueueResult(batch, ctx);
    expect(result.explicitAcks).toEqual(["m1"]);
    expect(result.retryMessages).toEqual([]);
  });
});
