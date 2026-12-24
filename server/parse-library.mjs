import { readFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { parseLibrary } from "./formats.mjs";

// A large Rekordbox export takes seconds and gigabytes to parse as a DOM. Parsing in a worker keeps
// playback and status requests responsive, and an out-of-memory parse ends the worker, not the service.
const heapLimit = Math.max(512, Math.min(4096, Math.floor(totalmem() / 2 ** 20 / 2)));

if (!isMainThread && workerData?.parseLibrary) {
  const { file } = workerData;
  readFile(file)
    .then((buffer) => parentPort.postMessage({ result: parseLibrary(file, buffer) }))
    .catch((error) => parentPort.postMessage({ error: error.message }));
}

export function readLibrary(file, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    // Named, not import.meta.url: the packaged service bundles this module into main.mjs and
    // ships the worker as its own server/parse-library.mjs entry next to it.
    const worker = new Worker(new URL("./parse-library.mjs", import.meta.url), {
      workerData: { parseLibrary: true, file },
      resourceLimits: { maxOldGenerationSizeMb: heapLimit },
    });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      fn(value);
      void worker.terminate();
    };
    const abort = () => finish(reject, signal.reason);
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", ({ result, error }) =>
      error ? finish(reject, Error(error)) : finish(resolve, result));
    worker.once("error", (error) =>
      finish(reject, error?.code === "ERR_WORKER_OUT_OF_MEMORY"
        ? Error("This library file is too large to read. Export a smaller playlist selection.")
        : error));
    worker.once("exit", () => finish(reject, Error("Could not read the library file.")));
  });
}
