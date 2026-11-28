import { startWorker } from "./workerRuntime";

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

startWorker(controller.signal).catch(() => {
  console.error("Worker startup or runtime failed; check configuration, bridge and database lease.");
  process.exitCode = 1;
}).finally(() => {
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
});
