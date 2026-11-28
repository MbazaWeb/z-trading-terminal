import { describe, it, expect, vi } from "vitest";
import { runWorkerScheduler } from "./workerScheduler";

describe("worker scheduler", () => {
  it("does not start an aborted worker", async () => {
    const controller = new AbortController();
    controller.abort();
    const cycle = vi.fn(async () => {});
    await runWorkerScheduler({cycle,signal:controller.signal,onError:vi.fn()});
    expect(cycle).not.toHaveBeenCalled();
  });
  it("rejects unsafe intervals", async () => {
    await expect(runWorkerScheduler({cycle:async()=>{},signal:new AbortController().signal,onError:vi.fn(),intervalMs:1})).rejects.toThrow();
  });
  it("recovers from failure without overlapping cycles", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const onError = vi.fn();
    const cycle = vi.fn(async () => { throw new Error("temporary"); });
    try {
      const running = runWorkerScheduler({cycle,signal:controller.signal,onError});
      await vi.advanceTimersByTimeAsync(45000);
      expect(cycle).toHaveBeenCalledTimes(2);
      expect(onError).toHaveBeenCalledTimes(2);
      controller.abort();
      await running;
    } finally { controller.abort(); vi.useRealTimers(); }
  });
});
