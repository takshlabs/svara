import { albumBlocker, importReferenceLibrary } from "./helpers/reference-library.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const headers = { "x-taal": "1" };
const ui = "// Gate test interface";

test("The trial gate survives service errors, a torn state file and a new code after expiry", { timeout: 60_000 }, { skip: process.env.CI ? albumBlocker : false }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "svara-trial-gate-"));
  const first = randomUUID(), second = randomUUID();
  // Each code gets its own lifetime from its first check, like the Worker.
  const lifetimes = new Map([[first, 6000], [second, 60_000]]);
  const started = new Map();
  let failing = false;
  const licensing = createServer(async (req, res) => {
    let input = "";
    for await (const chunk of req) input += chunk;
    if (failing) {
      res.writeHead(503);
      return res.end();
    }
    const { code } = JSON.parse(input);
    const now = Date.now();
    if (!lifetimes.has(code)) {
      res.writeHead(403);
      return res.end(JSON.stringify({ status: "invalid" }));
    }
    if (!started.has(code)) started.set(code, now);
    const expires = started.get(code) + lifetimes.get(code);
    if (expires <= now) {
      res.writeHead(403);
      return res.end(JSON.stringify({ status: "expired" }));
    }
    const checked = JSON.parse(input);
    res.end(JSON.stringify({ expires, now, ui: checked.load ? ui : undefined }));
  });
  licensing.listen(0, "127.0.0.1");
  await once(licensing, "listening");
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) {
      const exit = once(child, "exit");
      child.stdin.end();
      await exit;
    }
    licensing.close();
    await rm(dir, { recursive: true, force: true });
  });
  const stage = join(dir, "server.mjs");
  execFileSync(process.execPath, [
    "--input-type=module", "-e",
    `import { build } from "esbuild";
     await build({entryPoints:["server/main.mjs"],outfile:process.argv[1],bundle:true,
       format:"esm",platform:"node",inject:["desktop/gate.mjs"],
       define:{TRIAL_URL:JSON.stringify(process.argv[2]),TRIAL_VERSION:JSON.stringify(process.argv[3])}});`,
    stage, "http://127.0.0.1:" + licensing.address().port, createHash("sha256").update(ui).digest("hex"),
  ]);

  // A crash during the first write left a torn file. The device id must survive.
  const home = join(dir, "home");
  await mkdir(home, { recursive: true });
  await importReferenceLibrary(home);
  const device = randomUUID();
  await writeFile(join(home, "trial.json"), `{"device":"${device}","co`);
  child = spawn(process.execPath, [stage], {
    env: { ...process.env, PORT: "0", TAAL_HOME: home, TAAL_PARENT: "1" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const [line] = await once(child.stdout, "data");
  const origin = String(line).trim();
  const get = (path) => fetch(origin + path);
  const post = (path, body) => fetch(origin + path, { method: "POST", headers, body });
  const trial = async (code) => (await post("/trial", JSON.stringify({ code }))).json();

  const page = await get("/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Activate Srāva Pilot/);
  assert.equal(JSON.parse(await readFile(join(home, "trial.json"), "utf8")).device, device);

  assert.equal((await trial(first)).active, true);
  // Past the renewal point (half the lease), the invite service fails. The lease keeps the studio open.
  const expiry = started.get(first) + lifetimes.get(first);
  await delay(Math.max(0, started.get(first) + lifetimes.get(first) / 2 + 300 - Date.now()));
  failing = true;
  const blip = await trial();
  assert.equal(blip.active, true);
  assert.equal(blip.retry, true);
  assert.equal((await post("/library", "{}")).status, 200);
  failing = false;
  const recovered = await trial();
  assert.equal(recovered.active, true);
  assert.equal(recovered.retry, false);

  // At expiry the studio closes and the expiry screen still accepts a new code.
  await delay(Math.max(0, expiry + 400 - Date.now()));
  assert.equal((await post("/library", "{}")).status, 403);
  const ended = await (await get("/")).text();
  assert.match(ended, /Your trial has ended/);
  assert.match(ended, /New access code/);
  assert.equal((await trial(randomUUID())).active, false);
  const renewed = await trial(second);
  assert.equal(renewed.active, true);
  assert.equal((await post("/library", "{}")).status, 200);
  assert.equal(JSON.parse(await readFile(join(home, "trial.json"), "utf8")).code, second);
});
