import { execFile } from "node:child_process";

// Children started by the service. Shutdown ends them so no FFmpeg outlives the app,
// including on macOS, which has no job object to do it.
const children = new Set();

export function track(child) {
  children.add(child);
  child.once("exit", () => children.delete(child));
  child.once("error", () => children.delete(child));
  return child;
}

export function killChildren() {
  for (const child of children) {
    try {
      child.kill();
    } catch {}
  }
  children.clear();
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
