import { DatabaseSync } from "node:sqlite";
import { doStorage } from "./helpers/do-sql.mjs";
import { SyncVault } from "../cloud/vault.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY } from "../cloud/entitlement.mjs";
import { createCloud } from "./helpers/cloud.mjs";

const email = "dj@example.com";
const item = {
  kind: "list",
  id: "L1",
  base: 0,
  data: { name: "Warmup" },
  deleted: false,
};
const device = crypto.randomUUID();
async function setup() {
  const c = await createCloud();
  const a = await c.signIn(email, { device });
  c.advance(60000);
  const b = await c.signIn(email, { device: crypto.randomUUID() });
  c.advance(60000);
  const web = await c.signIn(email);
  const push = (records, auth = a) =>
    c.call("POST", "/api/sync", { ...auth, body: { records } });
  const pull = (query = "", auth = b) =>
    c.call("GET", "/api/sync" + query, auth);
  return { c, a, b, web, push, pull };
}
test("sync: another device can read the change", async () => {
  const { c, push, pull } = await setup();
  assert.deepEqual((await push([item])).json, {
    applied: [{ kind: "list", id: "L1", seq: 1 }],
    conflicts: [],
  });
  const page = (await pull("?since=0")).json;
  assert.deepEqual(page, {
    records: [
      {
        kind: "list",
        id: "L1",
        data: item.data,
        deleted: false,
        seq: 1,
        device,
        updated: c.now(),
      },
    ],
    next: 1,
    more: false,
  });
  assert.deepEqual((await pull("?since=1")).json, {
    records: [],
    next: 1,
    more: false,
  });
  const other = await c.signIn("other@example.com", { device });
  assert.deepEqual((await pull("", other)).json.records, []);
});
test("sync: concurrent creation and updates each have one winner", async () => {
  const { a, b, push } = await setup();
  for (const base of [0, 1]) {
    const results = await Promise.all(
      [a, b].map((auth, i) => push([{ ...item, base, data: { i } }], auth)),
    );
    const won = results.find((r) => r.json.applied.length);
    const lost = results.find((r) => r.json.conflicts.length);
    assert.equal(won.json.applied[0].seq, base + 1);
    assert.deepEqual(lost.json.applied, []);
    assert.equal(lost.json.conflicts[0].seq, base + 1);
    assert.equal(lost.json.conflicts[0].data.i, results.indexOf(won));
  }
});
test("sync: deletion, export and recreation", async () => {
  const { c, web, push, pull } = await setup();
  await push([item, { ...item, id: "L2" }]);
  const del = { ...item, base: 1, data: null, deleted: true };
  assert.equal((await push([del])).json.applied[0].seq, 3);
  const [row] = (await pull("?since=2")).json.records;
  assert.equal(row.data, null);
  assert.equal(row.deleted, true);
  const out = await c.call("POST", "/api/sync/export", web);
  assert.equal(
    out.headers.get("content-disposition"),
    'attachment; filename="svara-library.json"',
  );
  assert.deepEqual(
    out.json.records.map((r) => r.id),
    ["L2"],
  );
  assert.equal((await push([item])).json.applied[0].seq, 4);
});
test("sync: the next page starts after the last sequence number", async () => {
  const { push, pull } = await setup();
  await push(Array.from({ length: 7 }, (_, i) => ({ ...item, id: String(i) })));
  const first = (await pull("?limit=3")).json;
  assert.equal(first.records.length, 3);
  assert.equal(first.more, true);
  assert.equal(first.next, 3);
  assert.deepEqual(
    (await pull("?since=3&limit=3")).json.records.map((r) => r.seq),
    [4, 5, 6],
  );
  assert.equal((await pull("?limit=0")).json.records.length, 1);
});
test("sync: invalid or large changes cannot cause a partial update", async () => {
  const { push, pull } = await setup();
  for (const bad of [
    { kind: "x" },
    { id: "" },
    { id: "x/y" },
    { id: 123 },
    { base: 0.2 },
    { base: -1 },
    { data: null },
    { data: [] },
    { deleted: true },
    { deleted: 0 },
    { data: { s: "a".repeat(262144) } },
  ]) {
    const res = await push([item, { ...item, ...bad }]);
    assert.equal(res.status, 400);
    assert.equal(res.json.code, "record");
  }
  for (const records of [
    Array(201).fill(item),
    [{ ...item, data: { s: "a".repeat(1048576) } }],
  ]) {
    const res = await push(records);
    assert.equal(res.status, 413);
    assert.equal(res.json.code, "size");
  }
  assert.deepEqual((await pull()).json.records, []);
});
test("sync: web and revoked or idle app sessions cannot use sync", async () => {
  const { c, a, b, web, push, pull } = await setup();
  for (const res of [await push([item], web), await pull("", web)]) {
    assert.equal(res.status, 403);
    assert.equal(res.json.code, "app");
  }
  await c.call("POST", "/api/auth/signout", a);
  assert.equal((await push([item], a)).status, 401);
  c.advance(180 * DAY);
  assert.equal((await pull("", b)).status, 401);
});
test("sync: a lapsed account can still read its library", async () => {
  const { c, push, pull } = await setup();
  await push([item]);
  c.advance(15 * DAY);
  const failure = await push([item]);
  assert.equal(failure.status, 402);
  assert.equal(failure.json.code, "plan");
  assert.equal((await pull()).json.records.length, 1);
});

test("sync: the quota rolls back the entire batch, including its sequence numbers", async () => {
  const db = new DatabaseSync(":memory:");
  const vault = new SyncVault({ storage: doStorage(db) });
  db.exec("UPDATE meta SET v=249999 WHERE k='live'");
  const push = (records) =>
    vault.fetch(
      new Request("https://vault/push", {
        method: "POST",
        body: JSON.stringify({ records, device, now: 1 }),
      }),
    );
  const res = await push([item, { ...item, id: "b" }]);
  assert.equal(res.status, 413);
  assert.equal((await res.json()).code, "quota");
  assert.equal(db.prepare("SELECT count(*) AS n FROM records").get().n, 0);
  assert.equal((await (await push([item])).json()).applied[0].seq, 1);
  assert.equal((await push([{ ...item, base: 1 }])).status, 200);
  assert.equal(
    (
      await push([
        { ...item, base: 2, deleted: true, data: null },
        { ...item, id: "b" },
      ])
    ).status,
    200,
  );
  assert.equal(db.prepare("SELECT v FROM meta WHERE k='live'").get().v, 250000);
  db.close();
});
