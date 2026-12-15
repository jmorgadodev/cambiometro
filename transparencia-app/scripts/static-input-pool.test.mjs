import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { runPool } from "./static-input-pool.mjs";

describe("runPool", () => {
  it("processes every index exactly once", async () => {
    const seen = [];
    await runPool(7, 3, async (index) => { seen.push(index); });
    assert.deepEqual(seen.sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6]);
  });

  it("never exceeds the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    await runPool(12, 4, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
    });
    assert.ok(peak <= 4, `peak ${peak}`);
  });

  it("stops starting new work after the first error and rethrows it", async () => {
    const started = [];
    const failure = new Error("boom");
    await assert.rejects(
      runPool(20, 2, async (index) => {
        started.push(index);
        await Promise.resolve();
        if (index === 2) throw failure;
      }),
      (error) => error === failure,
    );
    assert.ok(started.length < 20, `started ${started.length}`);
  });

  it("handles an empty workload", async () => {
    let calls = 0;
    await runPool(0, 4, async () => { calls += 1; });
    assert.equal(calls, 0);
  });

  it("rejects invalid limits", async () => {
    await assert.rejects(runPool(1, 0, async () => {}), /INVALID_POOL_LIMIT/);
    await assert.rejects(runPool(1, 1.5, async () => {}), /INVALID_POOL_LIMIT/);
  });
});
