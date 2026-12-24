import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";
import * as F from "../src/flow.mjs";

const ids = (flow, keys) =>
  keys.map((k) => flow.nodes.find((n) => n.key === k).id).join("");
const links = (flow) => flow.links.map((l) => ids(flow, l)).join(" ");
const key = (flow, id) => flow.nodes.find((n) => n.id === id).key;
const overlaps = (flow) =>
  flow.nodes.some((a, i) =>
    flow.nodes
      .slice(i + 1)
      .some(
        (b) =>
          Math.abs(a.x - b.x) < F.cardWidth &&
          Math.abs(a.y - b.y) < F.cardHeight,
      ),
  );

// a → b → c, with d and e as other options after b, and d joining back at c.
function sample() {
  let f = F.chain(["a", "b", "c"]);
  f = F.branch(f, key(f, "b"), ["d", "e"]);
  return F.link(f, key(f, "d"), key(f, "c"));
}

test("Branches keep the main path and never land on other tracks", () => {
  const f = sample();
  assert.equal(links(f), "ab bc bd be dc");
  assert.deepEqual(F.mainPath(f), ["a", "b", "c"]);
  assert.ok(!overlaps(f));
  // A loose track placed first doesn't take over the main path.
  const loose = {
    ...f,
    nodes: [
      ...F.place({ nodes: [], links: [] }, ["z"], 0, 900).nodes,
      ...f.nodes,
    ],
  };
  assert.deepEqual(F.mainPath(loose), ["a", "b", "c"]);
  assert.deepEqual(F.mainPath({ nodes: [], links: [] }), []);
});

test("The main path can be sent through any place or link", () => {
  const f = sample();
  const via = (...on) =>
    F.mainPath(
      F.through(
        f,
        on.map((id) => key(f, id)),
      ),
    ).join("");
  assert.equal(via("e"), "abe");
  assert.equal(via("d"), "abdc");
  assert.equal(via("d", "c"), "abdc");
  assert.equal(via("a"), "abc");
  // Only the order changes, so switching back restores the first path.
  const there = F.through(f, [key(f, "e")]);
  assert.equal(there.links.length, f.links.length);
  assert.deepEqual(F.mainPath(F.through(there, [key(f, "c")])), [
    "a",
    "b",
    "c",
  ]);
  // From another start.
  let two = F.place(f, ["z"], 0, 900);
  two = F.link(two, key(two, "z"), key(two, "e"));
  assert.deepEqual(F.mainPath(two), ["a", "b", "c"]);
  assert.deepEqual(F.mainPath(F.through(two, [key(two, "z")])), ["z", "e"]);
});

test("Links refuse loops, repeats and a track leading to itself", () => {
  const f = sample();
  const problem = (a, b) => F.linkProblem(f, key(f, a), key(f, b));
  assert.match(problem("c", "a"), /loop/);
  assert.match(problem("a", "a"), /itself/);
  assert.match(problem("a", "b"), /already/);
  assert.equal(problem("e", "c"), null);
});

test("Removing a track joins its neighbours; inserting and moving keep options", () => {
  const f = sample();
  assert.equal(links(F.remove(f, [key(f, "b")])), "ac ad ae dc");
  // d already led to c, so removing it adds no second b → c link.
  assert.equal(links(F.remove(f, [key(f, "d")])), "ab bc be");
  const on = [key(f, "a"), key(f, "b")];
  const more = F.insert(f, on, ["x", "y"]);
  assert.equal(links(more), "ax xy yb bc bd be dc");
  assert.ok(!overlaps(more));
  assert.equal(links(F.moveInto(f, key(f, "e"), on)), "ae eb bc bd dc");
  assert.equal(F.moveInto(f, key(f, "a"), on), f);
  assert.equal(links(F.unlink(f, ...on)), "bc bd be dc");
});

test("Arranging puts every track after the ones that lead to it", () => {
  const messy = sample();
  messy.nodes = messy.nodes.map((n) => ({ ...n, x: 5, y: 5 }));
  const f = F.arrange(F.place(messy, ["z"], 0, 0));
  const at = new Map(f.nodes.map((n) => [n.key, n]));
  for (const [a, b] of f.links) assert.ok(at.get(a).x < at.get(b).x);
  assert.ok(!overlaps(f));
});

test("A saved flow follows its main path and survives removed tracks", () => {
  const dir = mkdtempSync(join(tmpdir(), "svara-flow-"));
  let lib = new Library(dir);
  for (const track of demo().tracks.slice(0, 4))
    lib.save({ ...track, demo: false });
  const [a, b, c, d] = lib.library().tracks.map((t) => t.id);
  let flow = F.chain([a, b, c]);
  flow = F.branch(flow, flow.nodes[0].key, [d, d]);
  const list = {
    id: "f",
    name: "Flow",
    kind: "set",
    chapters: [{ name: "Opening", ids: [], target: 0 }],
    flow,
  };
  const save = (extra) =>
    lib.mutate({ action: "save", list: { ...list, ...extra } });
  save();
  lib.db.close();
  lib = new Library(dir);
  const read = () => lib.library().lists.find((l) => l.id === "f");
  assert.deepEqual(read().flow, flow);
  assert.deepEqual(read().chapters[0].ids, [a, b, c]);
  lib.mutate({ action: "remove", ids: [b] });
  assert.deepEqual(read().chapters[0].ids, [a, c]);
  assert.equal(read().flow.nodes.length, 4);

  const [p, q] = flow.nodes.map((n) => n.key);
  const bad = (patch) =>
    assert.throws(() => save({ flow: { ...flow, ...patch } }));
  bad({
    links: [
      [p, q],
      [q, p],
    ],
  });
  bad({ links: [[p, "nowhere"]] });
  bad({ nodes: [{ key: "k", id: a, x: NaN, y: 0 }], links: [] });
  bad({ nodes: "x" });
  lib.db.close();
});

test("A flow with too many links is refused before any routing work", () => {
  const nodes = [
    { key: "a", id: "t1", x: 0, y: 0 },
    { key: "b", id: "t2", x: 1, y: 0 },
  ];
  const links = Array.from({ length: 8001 }, () => ["a", "b"]);
  assert.throws(() => F.cleanFlow({ nodes, links }, new Set(["t1", "t2"])), /Invalid flow/);
});
