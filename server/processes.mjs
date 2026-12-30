import { execFile } from "node:child_process";
import { isMainThread, parentPort } from "node:worker_threads";

// Containers that FFmpeg may open. Every decoder uses this list.
export const formats = "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf";

// Children started by the service. Shutdown ends them so no FFmpeg outlives the app,
// including on macOS, which has no job object to do it.
const children = new Set();
// Process ids that analysis workers report. Worker threads have their own copy of this module.
const workerChildren = new Set();

function report(message) {
  try {
    parentPort?.postMessage(message);
  } catch {}
}
export function track(child) {
  children.add(child);
  const done = () => {
    children.delete(child);
    if (!isMainThread && child.pid) report({ childExit: child.pid });
  };
  child.once("exit", done);
  child.once("error", done);
  if (!isMainThread && child.pid) report({ child: child.pid });
  return child;
}
// Called in the main thread with messages from an analysis worker.
export function trackWorkerChild({ child, childExit }) {
  if (child) workerChildren.add(child);
  if (childExit) workerChildren.delete(childExit);
}
export function forgetWorkerChildren(pids) {
  for (const pid of pids) workerChildren.delete(pid);
}

export function killChildren() {
  for (const child of children) {
    try {
      child.kill();
    } catch {}
  }
  children.clear();
  for (const pid of workerChildren) {
    try {
      process.kill(pid);
    } catch {}
  }
  workerChildren.clear();
}

// execFile with a hidden window, a bounded output buffer, and shutdown tracking.
export function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    track(
      execFile(
        file,
        args,
        { windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...options },
        (error, stdout, stderr) =>
          error ? reject(error) : resolve({ stdout, stderr }),
      ),
    );
  });
}

// Runs at most `size` tasks at once and queues the rest in order.
export function limiter(size) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= size || !queue.length) return;
    active++;
    const { task, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };
  return (task) =>
    new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      next();
    });
}
