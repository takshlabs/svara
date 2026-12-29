import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "../server/account.mjs";
import { Library } from "../server/library.mjs";
import { Sync } from "../server/sync.mjs";
import { createCloud } from "./helpers/cloud.mjs";
process.env.TAAL_VAULT = "memory";
async function pair(t) {
  const c = await createCloud(),
    server = await c.serve(),
    email = "pair@example.org";
  t.after(async () => {
    await server.close();
    c.db.close();
  });
  async function device() {
    const dir = mkdtempSync(join(tmpdir(), "pair-")),
      l = new Library(dir),
      a = new Account({
        dir,
        cloud: server.url,
        passKey: c.publicKey,
        now: c.now,
      });
    t.after(() => {
      l.db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    await a.start(email);
    await a.verify(email, c.lastCode(email));
    c.advance(61000);
    const s = new Sync({ library: l, account: a, now: c.now });
    return {
      l,
      a,
      s,
      async run(state = "idle") {
        await s.run();
        assert.equal(s.status().state, state, s.status().text);
      },
    };
  }
  return { A: await device(), B: await device(), c };
}
test("Sync keeps both sets, combines cues and keeps local audio", async (t) => {
  const { A, B, c } = await pair(t);
  for (const [side, id] of [
    [A, "a"],
    [A, "b"],
    [B, "a"],
  ]) {
    const path = join(side.l.dir, id + ".wav");
    writeFileSync(path, "test");
    side.l.save({
      id,
      path,
      title: id,
      artist: "DJ",
      duration: 60,
      notes: "",
      tags: [],
      cues: [{ time: side === A ? 1 : 30 }],
      bpm: side === A ? 127 : 129,
      bpmSource: "Analysis",
    });
  }
  const set = (side, ids) =>
    side.l.saveList({
      id: "L",
      name: "Warmup",
      kind: "set",
      folders: [],
      chapters: [{ ids, name: "Part" }],
    });
  set(A, ["a", "b", "a"]);
  await A.run();
  await B.run();
  await A.run();
  const tracks = B.l.library().tracks;
  assert.equal(tracks.length, 2);
  const away = tracks.find((t) => t.away);
  assert.equal(away.title, "b");
  assert.deepEqual(B.l.lists()[0].chapters[0].ids, ["a", away.id, "a"]);
  assert.equal(A.l.get("a").bpm, 127);
  assert.deepEqual(
    A.l.get("a").cues.map((c) => c.time),
    [1, 30],
  );
  B.l.edit({ ids: ["a"], patch: { notes: "B" } });
  await B.run();
  await A.run();
  assert.equal(A.l.get("a").notes, "B");
  B.l.edit({ ids: ["a"], patch: { bpm: 126 } });
  await B.run();
  await A.run();
  assert.equal(A.l.get("a").bpm, 126);
  assert.equal(A.l.get("a").bpmSource, "Manual");
  set(A, ["b"]);
  set(B, ["a"]);
  await A.run();
  await B.run();
  await A.run();
  assert(A.l.lists().some((l) => l.name === "Warmup (this computer)"));
  B.l.mutate({ action: "remove", ids: [away.id] });
  await B.run();
  await A.run();
  assert.equal(A.l.get("b").title, "b");
  A.l.mutate({ action: "remove", ids: ["a"] });
  await A.run();
  await B.run();
  assert.throws(() => B.l.get("a"));
  assert(existsSync(join(B.l.dir, "a.wav")));
  c.advance(20 * 864e5);
  await B.a.refresh();
  await B.run("paused");
  await B.a.signOut();
  await B.a.start("other@example.org");
  await B.a.verify("other@example.org", c.lastCode("other@example.org"));
  await B.run("linked");
  assert.match(B.s.status().text, /pair@example.org/);
});

function add(side, id, name = id) {
  const path = join(side.l.dir, name + ".wav");
  writeFileSync(path, "audio");
  side.l.save({ id, path, title: id, artist: "Test", duration: 30, notes: "" });
}
test("Sync maps flows, sets, mixes and preferences to placeholders", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  add(A, "last");
  const nodes = [
    { key: "x", x: 1, y: 2, id: "first" },
    { key: "y", x: 10, y: 2, id: "last" },
  ];
  A.l.mutate({
    action: "save",
    list: {
      id: "flow",
      name: "? Test",
      kind: "set",
      canvas: true,
      chapters: [
        {
          name: "Start",
          ids: ["first", "last"],
          slots: [
            { x: 1, y: 2 },
            { x: 10, y: 2 },
          ],
        },
      ],
      flow: { nodes, links: [["x", "y"]] },
    },
  });
  A.l.setting("mixes", { '["first","last"]': { fade: 1 } });
  A.l.setting("basket", ["last", "first"]);
  A.l.setting("matchFork", "learned");
  A.l.setting("layout", "grid");
  await A.run();
  await B.run();
  const tracks = B.l.library().tracks;
  assert.deepEqual(
    tracks.map((t) => [t.title, t.away]),
    [
      ["first", true],
      ["last", true],
    ],
  );
  const ids = tracks.map((t) => t.id);
  const [list] = B.l.lists();
  assert.deepEqual(list.chapters[0].ids, ids);
  assert.deepEqual(
    list.flow.nodes.map((n) => n.id),
    ids,
  );
  assert.deepEqual(list.chapters[0].slots, [
    { x: 1, y: 2 },
    { x: 10, y: 2 },
  ]);
  assert.deepEqual(B.l.setting("mixes")[JSON.stringify(ids)], { fade: 1 });
  assert.deepEqual(B.l.setting("basket"), ids.toReversed());
  assert.equal(B.l.setting("layout"), null);
  assert.equal(B.l.setting("matchFork"), "learned");
  A.l.mutate({ action: "remove", ids: ["first"] });
  await A.run();
  await B.run();
  assert.deepEqual(B.l.setting("mixes"), {});
  assert.deepEqual(B.l.setting("basket"), [ids[1]]);
});
test("A hidden placeholder does not send edits or a deletion", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  await A.run();
  await B.run();
  const ids = B.l.library().tracks.map((t) => t.id);
  B.l.mutate({ action: "remove", ids });
  B.l.edit({ ids, patch: { notes: "private" } });
  await B.run();
  await A.run();
  assert.equal(A.l.get("first").notes, "");
});
test("A local edit wins over a deletion and a remote edit wins over a local deletion", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  add(B, "first");
  await A.run();
  await B.run();
  const remove = () => A.l.mutate({ action: "remove", ids: ["first"] });
  remove();
  B.l.edit({ ids: ["first"], patch: { notes: "saved" } });
  await A.run();
  await B.run();
  await A.run();
  const [restored] = A.l.library().tracks;
  assert.equal(restored.notes, "saved");
  assert.equal(restored.away, true);
  B.l.mutate({ action: "remove", ids: ["first"] });
  A.l.edit({ ids: [restored.id], patch: { notes: "second edit" } });
  await A.run();
  await B.run();
  assert.equal(B.l.library().tracks[0].notes, "second edit");
});
test("A push conflict merges remote notes and retries the local edit", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  add(B, "first");
  await A.run();
  await B.run();
  A.l.edit({ ids: ["first"], patch: { notes: "remote" } });
  B.l.edit({ ids: ["first"], patch: { notes: "local", rating: 4 } });
  const request = B.a.request.bind(B.a);
  let posts = 0;
  B.a.request = async (method, ...args) => {
    if (method === "POST" && ++posts === 1) await A.run();
    return request(method, ...args);
  };
  await B.run();
  await A.run();
  assert.equal(posts, 2);
  for (const side of [A, B]) {
    assert.equal(side.l.get("first").rating, 4);
    assert.equal(side.l.get("first").notes, "remote");
  }
});
test("A lapsed account can receive changes only", async (t) => {
  const { A, B, c } = await pair(t);
  add(A, "first");
  await A.run();
  await B.run();
  A.l.edit({ ids: ["first"], patch: { notes: "before expiry" } });
  await A.run();
  B.l.edit({ ids: [B.l.library().tracks[0].id], patch: { rating: 3 } });
  c.advance(20 * 864e5);
  await B.a.refresh();
  await A.a.refresh();
  await B.run("paused");
  await A.run("paused");
  assert.equal(B.l.library().tracks[0].notes, "before expiry");
  assert.equal(A.l.get("first").rating, undefined);
  assert.equal(B.s.status().pending, 1);
});
test("Sync status reports elapsed time, network loss and sign-out", async (t) => {
  const { A, c } = await pair(t);
  const status = await A.s.run();
  assert.equal(status.text, "Synced just now");
  c.advance(61000);
  assert.equal(A.s.status().text, "Synced 1 min ago");
  c.advance(3600e3);
  assert.match(A.s.status().text, /^Synced at \d\d:\d\d$/);
  A.a.fetch = async () => {
    throw Error("offline");
  };
  await A.run("error");
  assert.equal(
    A.s.status().error,
    "Could not reach Svara Cloud. Sync will try again.",
  );
  A.a.signOutLocal();
  await A.run("off");
});
test("Stopping a cycle discards an in-flight response", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  await A.run();
  const request = B.a.request.bind(B.a);
  B.a.request = async (...args) => {
    const result = await request(...args);
    B.s.stop();
    return result;
  };
  await B.s.run();
  assert.equal(B.l.setting("syncAccount"), null);
  assert.equal(B.l.library().tracks.length, 0);
});
test("A later page fills unknown tracks without sending provisional titles", async (t) => {
  const { A, B } = await pair(t);
  const records = [
    {
      kind: "list",
      id: "L",
      base: 0,
      deleted: false,
      data: {
        name: "Set",
        kind: "set",
        chapters: [{ name: "Start", ids: ["fabc"] }],
      },
    },
  ];
  await A.a.request("POST", "/api/sync", { records });
  await B.run();
  const [unknown] = B.l.library().tracks;
  assert.equal(unknown.title, "Unknown track");
  const result = await A.a.request("POST", "/api/sync", {
    records: [
      {
        kind: "track",
        id: "fabc",
        base: 0,
        deleted: false,
        data: { title: "Known" },
      },
    ],
  });
  assert.equal(result.json.conflicts.length, 0);
  await B.run();
  assert.equal(B.l.get(unknown.id).title, "Known");
});
test("Large sync uses bounded requests, follows pages and does not upload files", async (t) => {
  const { A, B } = await pair(t);
  for (let i = 0; i < 501; i++)
    A.l.save({
      id: "t" + i,
      title: "T" + i,
      sid: "f" + i,
      path: "/private/" + i + ".wav",
      wave: [200],
      ml: { value: i },
    });
  const request = A.a.request.bind(A.a);
  const sizes = [];
  A.a.request = async (method, path, body) => {
    if (body) {
      sizes.push(body.records.length);
      assert.doesNotMatch(JSON.stringify(body), /private|wave|ml"/);
    }
    return request(method, path, body);
  };
  await A.run();
  await B.run();
  assert.deepEqual(sizes, [200, 200, 101]);
  assert.equal(B.l.library().tracks.length, 501);
  assert.equal(B.l.setting("syncCursor"), 501);
});
test("A renamed file adopts the song ID and keeps its existing track ID", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  add(B, "local", "renamed");
  B.l.save({ ...B.l.get("local"), title: "first", duration: 31 });
  A.l.mutate({
    action: "save",
    list: { id: "L", name: "Set", chapters: [{ ids: ["first"] }] },
  });
  await A.run();
  await B.run();
  assert.equal(B.l.library().tracks.length, 1);
  assert.equal(B.l.get("local").sid, A.l.get("first").sid);
  assert.deepEqual(B.l.lists()[0].chapters[0].ids, ["local"]);
});
test("A synced Rekordbox edit survives an unedited local copy", async (t) => {
  const { A, B } = await pair(t);
  const rb = {
    id: "rb-1",
    name: "Current",
    kind: "playlist",
    chapters: [{ ids: [] }],
    origin: "rekordbox",
    snapshot: "/private/a.xml",
  };
  A.l.saveList({ ...rb, localEdits: true, name: "New" });
  B.l.saveList(rb);
  await A.run();
  await B.run();
  await A.run();
  assert.equal(A.l.lists()[0].name, "New");
  assert.equal(B.l.lists()[0].name, "New");
});
test("A remote removal clears references to a hidden track in local sets", async (t) => {
  const { A, B } = await pair(t);
  add(A, "first");
  await A.run();
  await B.run();
  const [placeholder] = B.l.library().tracks;
  B.l.mutate({
    action: "save",
    list: { id: "L", name: "Set", chapters: [{ ids: [placeholder.id] }] },
  });
  B.l.mutate({ action: "remove", ids: [placeholder.id] });
  A.l.mutate({ action: "remove", ids: ["first"] });
  await A.run();
  await B.run();
  await A.run();
  assert.deepEqual(B.l.lists()[0].chapters[0].ids, []);
  assert.deepEqual(A.l.lists()[0].chapters[0].ids, []);
  assert.equal(B.l.library().tracks.length, 0);
});
