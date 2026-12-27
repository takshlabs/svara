import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "preview-"));
let child, output;
async function start() {
  output = "";
  child = spawn(process.execPath, ["desktop/preview.mjs"], {
    env: { ...process.env, SVARA_PREVIEW_DIR: dir },
    stdio: ["ignore", "pipe", "inherit"],
  });
  child.stdout.on("data", (chunk) => (output += chunk));
  for (let i = 0; i < 200; i++) {
    if (output.includes("127.0.0.1:18781")) return;
    if (child.exitCode != null) break;
    await wait(50);
  }
  throw Error("Could not start the preview.");
}
async function stop() {
  if (child?.exitCode === null) {
    const exit = once(child, "exit");
    child.kill();
    await exit;
  }
}
async function post(path, params = {}) {
  const res = await fetch("http://127.0.0.1:18781/" + path, {
    method: "POST",
    headers: { "x-taal": "1" },
    body: JSON.stringify(params),
  });
  assert.equal(res.status, 200, path);
  return res.json();
}
try {
  await start();
  assert.equal((await fetch("http://127.0.0.1:18780/api/plans")).status, 200);
  assert.equal((await post("account")).signedIn, false);
  const email = "qa@example.org";
  await post("account/start", { email });
  const code = output.match(/\n(\d{6})\n/)?.[1];
  assert.equal(
    (await post("account/verify", { email, code })).entitlement.state,
    "trial",
  );
  await post("change", { action: "complete-setup" });
  assert.equal((await post("account/sync")).sync.state, "idle");
  await stop();
  await start();
  assert.equal((await post("account/refresh")).entitlement.state, "trial");
  assert.equal((await post("account/sync")).sync.state, "idle");
  console.log("Preview sign-in, setup, sync and restart passed.");
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
