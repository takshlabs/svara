import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createCloud } from "./helpers/cloud.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";
import { Library } from "../server/library.mjs";
import { access, changeAllowed } from "../server/policy.mjs";
test("read-only policy rejects new routes by default", () => {
  for (const path of [
    "/new",
    "/edit",
    "/transition",
    "/learn",
    "/review",
    "/audio",
    "/save-mix",
  ])
    assert.equal(access("POST", path), "blocked");
  assert.equal(access("POST", "/change"), "change");
  assert(changeAllowed("appearance") && !changeAllowed("basket"));
});
test("staged app enforces account policy from sign-in through expiry and backup", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "svara-stage-")),
    home = join(dir, "library");
  const cloud = await createCloud();
  cloud.setNow(Date.now());
  const http = await cloud.serve();
  t.after(async () => {
    await http.close();
    cloud.db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  if (!existsSync("dist/app.js")) execFileSync(process.execPath, ["build.mjs"]);
  const stage = (env = {}) =>
    execFileSync(process.execPath, ["desktop/stage.mjs", dir], {
      stdio: "pipe",
      env: {
        ...process.env,
        TRIAL_URL: "",
        SVARA_CLOUD_URL: http.url,
        SVARA_SITE_URL: http.url,
        SVARA_PASS_KEY: cloud.publicKey,
        ...env,
      },
    });
  assert.throws(() => stage({ TRIAL_URL: "https://invite.test" }), /not both/);
  assert.throws(() => stage({ SVARA_PASS_KEY: "abc" }), /SVARA_PASS_KEY/);
  assert.throws(
    () => stage({ SVARA_SITE_URL: "http://bad.test" }),
    /SVARA_SITE_URL/,
  );
  stage();
  assert(existsSync(join(dir, "dist/app.js")));
  assert(
    !readFileSync(join(dir, "dist/index.html"), "utf8").includes("trial.js"),
  );
  seedSampleFixture(home);
  const lib = new Library(home);
  lib.setting("setupPending", false);
  const id = lib.library().tracks[0].id;
  lib.db.close();
  const app = spawn(process.execPath, [join(dir, "server/main.mjs")], {
    env: {
      ...process.env,
      TAAL_HOME: home,
      PORT: "0",
      TAAL_REKORDBOX_DISCOVERY: "0",
      TAAL_VAULT: "memory",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const url = String((await once(app.stdout, "data"))[0]).trim();
    const post = (p, b = {}) =>
      fetch(url + "/" + p, {
        method: "POST",
        headers: { "X-Taal": "1" },
        body: JSON.stringify(b),
      });
    const audio = async () => {
      const res = await fetch(url + "/audio?id=" + id, {
        headers: { Range: "bytes=0-10" },
      });
      await res.arrayBuffer();
      return res.status;
    };
    assert.equal(await audio(), 402);
    assert.equal((await fetch(url + "/preview?id=" + id)).status, 402);
    assert.equal((await post("library")).status, 200);
    assert.equal((await post("waveform-colors", { id })).status, 402);
    assert.equal(
      (await post("change", { action: "layout", value: "grid" })).status,
      200,
    );
    assert.equal(
      (await post("change", { action: "basket", value: "add", ids: [id] }))
        .status,
      402,
    );
    assert.equal((await post("edit")).status, 402);
    const email = "test@example.org";
    await post("account/start", { email });
    const session = await (
      await post("account/verify", { email, code: cloud.lastCode(email) })
    ).json();
    assert.equal(session.entitlement.state, "trial");
    assert.equal(session.token, undefined);
    assert.equal(await audio(), 206);
    assert.equal(
      (await post("change", { action: "basket", value: "add", ids: [id] }))
        .status,
      200,
    );
    await post("account/sync");
    cloud.db.exec("UPDATE users SET trial_end=0");
    assert.equal(
      (await (await post("account/refresh")).json()).entitlement.state,
      "lapsed",
    );
    assert.equal((await post("edit")).status, 402);
    assert.equal(await audio(), 402);
    assert.equal((await post("backup")).status, 200);
    assert.equal(
      (await post("export", { ids: [id], name: "Test", type: "csv" })).status,
      200,
    );
    const backup = await (await post("library-backup")).json();
    const file = await fetch(url + backup.url);
    assert.equal(file.status, 200);
    assert((await file.arrayBuffer()).byteLength > 100);
    assert.equal(
      (await (await post("account/signout")).json()).signedIn,
      false,
    );
  } finally {
    if (app.exitCode === null) {
      app.kill();
      await once(app, "exit");
    }
  }
});
