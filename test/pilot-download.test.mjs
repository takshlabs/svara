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
  const bucket = {
    get: async (key) => {
      requests.push(key);
      return { body: "package", size: 7 };
    },
  };
  function request(platform, accessCode = code) {
    const body = new URLSearchParams({ platform, code: accessCode });
    return new Request("https://svara.test/download", {
      method: "POST", body, headers: { "Content-Length": String(body.toString().length) },
    });
  }
  const release = "v0.5.0-alpha.1";
  const page = await download(new Request("https://svara.test/download"), db, bucket, release);
  assert.match(await page.text(), /Version 0\.5\.0-alpha\.1/);
  assert.equal((await download(request("mac"), db, bucket)).status, 503);
  assert.equal((await download(request("mac", "invalid"), db, bucket, release)).status, 403);
  assert.deepEqual(requests, []);
  for (const [platform, name] of [["mac", "Svara-Mac.zip"], ["windows", "Svara-Windows-Setup.exe"]]) {
    const response = await download(request(platform), db, bucket, release);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="' + name + '"');
    assert.equal(await response.text(), "package");
    assert.equal(requests.at(-1), "releases/" + release + "/" + name);
  }
});
