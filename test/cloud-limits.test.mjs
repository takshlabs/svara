import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { d1 } from "./helpers/d1.mjs";
import { hit, used } from "../cloud/limits.mjs";
import { sendCode } from "../cloud/mail.mjs";
import { readJson, sameOrigin } from "../cloud/http.mjs";

const SCHEMA = readFileSync(
  new URL("../cloud/migrations/0001_accounts.sql", import.meta.url),
  "utf8",
);

function freshDb() {
  const DB = d1(new DatabaseSync(":memory:"));
  DB.exec(SCHEMA);
  return DB;
}

test("limits: fixed window", async () => {
  const DB = freshDb();
  assert.equal(await hit(DB, "k", 2, 1000, 0), true);
  assert.equal(await hit(DB, "k", 2, 1000, 0), true);
  assert.equal(await hit(DB, "k", 2, 1000, 0), false);
  assert.equal(await hit(DB, "k", 2, 1000, 1000), true);
  assert.equal(await used(DB, "k", 1000, 1000), 1);
  assert.equal(await used(DB, "missing", 1000, 0), 0);
});

test("limits: used is 0 once the window has passed", async () => {
  const DB = freshDb();
  await hit(DB, "k", 5, 1000, 0);
  assert.equal(await used(DB, "k", 1000, 999), 1);
  assert.equal(await used(DB, "k", 1000, 1000), 0);
});

test("schema: tables exist and the migration can run twice", async () => {
  const DB = freshDb();
  DB.exec(SCHEMA);
  const { results } = await DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).all();
  assert.deepEqual(
    results.map((r) => r.name),
    [
      "billing_events",
      "codes",
      "limits",
      "redemptions",
      "sessions",
      "subscriptions",
      "trials",
      "users",
    ],
  );
});

test("d1 shim: first, all, run, batch", async () => {
  const DB = freshDb();
  const ins = DB.prepare(
    "INSERT INTO users (id, email, created, trial_end) VALUES (?, ?, ?, ?)",
  );
  const r = await ins.bind("u1", "a@b.co", 1, 2).run();
  assert.equal(r.success, true);
  assert.equal(r.meta.changes, 1);
  const row = await DB.prepare("SELECT * FROM users WHERE id = ?")
    .bind("u1")
    .first();
  assert.deepEqual(row, {
    id: "u1",
    email: "a@b.co",
    created: 1,
    trial_end: 2,
  });
  assert.equal(Object.getPrototypeOf(row), Object.prototype);
  assert.equal(
    await DB.prepare("SELECT email FROM users WHERE id = ?")
      .bind("u1")
      .first("email"),
    "a@b.co",
  );
  assert.equal(
    await DB.prepare("SELECT * FROM users WHERE id = ?").bind("zz").first(),
    null,
  );
  await assert.rejects(
    DB.batch([
      ins.bind("u2", "c@d.co", 1, 2),
      ins.bind("u3", "a@b.co", 1, 2), // duplicate email
    ]),
  );
  const { results } = await DB.prepare("SELECT id FROM users").all();
  assert.deepEqual(
    results.map((x) => x.id),
    ["u1"],
  );
  const out = await DB.batch([
    ins.bind("u4", "e@f.co", 1, 2),
    DB.prepare("SELECT id FROM users ORDER BY id"),
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(
    out[1].results.map((x) => x.id),
    ["u1", "u4"],
  );
});

test("mail: memory provider", async () => {
  const box = [];
  await sendCode({ MAIL_PROVIDER: "memory", MAILBOX: box }, "a@b.co", "012345");
  assert.equal(box.length, 1);
  assert.equal(box[0].to, "a@b.co");
  assert.equal(box[0].subject, "Svara sign-in code");
  assert.ok(box[0].text.startsWith("012345\n\nEnter this code"));
  assert.deepEqual(Object.keys(box[0]), ["to", "subject", "text"]);
});

test("mail: unconfigured", async () => {
  await assert.rejects(sendCode({}, "a@b.co", "012345"), {
    status: 503,
    code: "mail",
  });
});

test("mail: log needs DEV", async () => {
  await assert.rejects(sendCode({ MAIL_PROVIDER: "log" }, "a@b.co", "012345"), {
    status: 503,
  });
});

test("http: readJson", async () => {
  const post = (body, headers = {}) =>
    new Request("https://x.test/api", { method: "POST", body, headers });
  await assert.rejects(readJson(post("x".repeat(20)), 10), { status: 413 });
  await assert.rejects(readJson(post("[1]")), { status: 400 });
  await assert.rejects(readJson(post("nope")), { status: 400 });
  assert.deepEqual(await readJson(post('{"a":1}')), { a: 1 });
});

test("http: sameOrigin", () => {
  const evil = new Request("https://x.test/api", {
    headers: { Origin: "https://evil.test" },
  });
  assert.equal(sameOrigin(evil), false);
  assert.equal(sameOrigin(new Request("https://x.test/api")), true);
  const own = new Request("https://x.test/api", {
    headers: { Origin: "https://x.test" },
  });
  assert.equal(sameOrigin(own), true);
});
