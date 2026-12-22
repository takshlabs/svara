import assert from "node:assert/strict";
import test from "node:test";
import { digest } from "../licensing/access.mjs";
import { download } from "../licensing/download.mjs";

test("pilot downloads require a code and both installers use one release", async () => {
  const code = "2bbf7d93-2700-4d9f-ab58-fe1739af0d3a";
  const id = await digest(code);
  const requests = [];
  const db = {
    prepare: () => ({ bind: (hash) => ({ first: async () => hash === id ? { active: 1 } : null }) }),
  };
  const release = "v0.5.0-alpha.2";
  const oldRelease = "v0.5.0-alpha.1";
  const files = new Set([
    `releases/${release}/Svara-Mac.dmg`,
    `releases/${release}/Svara-Mac.zip`,
    `releases/${release}/Svara-Windows-Setup.exe`,
    `releases/${oldRelease}/Svara-Mac.zip`,
  ]);
  const bucket = {
    head: async (key) => files.has(key) ? { size: 7 } : null,
    get: async (key) => {
      requests.push(key);
      return files.has(key) ? { body: "package", size: 7 } : null;
    },
  };
  function request(platform, accessCode = code, version) {
    const body = new URLSearchParams({ platform, code: accessCode });
    const url = new URL("https://svara.test/download");
    if (version) url.searchParams.set("release", version);
    return new Request(url, {
      method: "POST", body, headers: { "Content-Length": String(body.toString().length) },
    });
  }
  const pageRequest = new Request("https://svara.test/download");
  const html = await (await download(pageRequest, db, bucket, release)).text();
  assert.match(html, /Version 0\.5\.0-alpha\.2/);
  assert.match(html, /action="\/download\?release=v0\.5\.0-alpha\.2"/);
  assert.match(html, /Open <strong>Svara-Mac\.dmg/);
  assert.match(html, /Open Anyway/);
  assert.equal((await download(request("mac"), db, bucket)).status, 503);
  assert.equal((await download(request("mac", "invalid"), db, bucket, release)).status, 403);
  const changed = await download(request("mac", code, oldRelease), db, bucket, release);
  assert.equal(changed.status, 409);
  assert.match(await changed.text(), /action="\/download\?release=v0\.5\.0-alpha\.2"/);
  assert.deepEqual(requests, []);
  for (const [platform, name, type] of [
    ["mac", "Svara-Mac.dmg", "application/x-apple-diskimage"],
    ["windows", "Svara-Windows-Setup.exe", "application/octet-stream"],
  ]) {
    const response = await download(request(platform, code, release), db, bucket, release);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="' + name + '"');
    assert.equal(response.headers.get("content-type"), type);
    assert.equal(await response.text(), "package");
    assert.equal(requests.at(-1), "releases/" + release + "/" + name);
  }
  const oldHtml = await (await download(pageRequest, db, bucket, oldRelease)).text();
  assert.match(oldHtml, /Open <strong>Svara-Mac\.zip/);
  assert.doesNotMatch(oldHtml, /Svara-Mac\.dmg/);
  const oldDownload = await download(request("mac"), db, bucket, oldRelease);
  assert.equal(oldDownload.headers.get("content-disposition"), 'attachment; filename="Svara-Mac.zip"');
  assert.deepEqual(requests.slice(-2), [
    `releases/${oldRelease}/Svara-Mac.dmg`,
    `releases/${oldRelease}/Svara-Mac.zip`,
  ]);
});
