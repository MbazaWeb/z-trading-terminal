import { startWorker } from "../src/lib/ai/workerRuntime";

const controller = new AbortController();
process.once("SIGINT", () => controller.abort());
process.once("SIGTERM", () => controller.abort());

startWorker(controller.signal).catch(() => {
  console.error("Worker startup or shutdown failed. Check owner, bridge and database configuration.");
  process.exitCode = 1;
});
