export async function runWorkerScheduler(options: {
  cycle: () => Promise<unknown>;
  signal: AbortSignal;
  onError: (error: unknown) => void;
  intervalMs?: number;
}) {
  const interval = options.intervalMs ?? 45000;
  if (!Number.isSafeInteger(interval) || interval < 45000 || interval > 3600000)
    throw new Error("Invalid worker interval");
  while (!options.signal.aborted) {
    const started = Date.now();
    try {
      await options.cycle();
    } catch (error) {
      options.onError(error);
    }
    if (options.signal.aborted) break;
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        options.signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(1000, interval - (Date.now() - started)));
      options.signal.addEventListener("abort", finish, {once:true});
      if (options.signal.aborted) finish();
    });
  }
}
