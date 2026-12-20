import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { compareTracks } from "../src/discovery.mjs";
import { transitionPlan } from "../src/grid.mjs";
import { transition } from "../server/transition.mjs";
import { rate } from "../server/mix.mjs";

const [dir] = process.argv.slice(2);
if (!dir) throw Error("Supply the Taalsamhit data folder.");
const db = new DatabaseSync(join(dir, "library.sqlite"), { readOnly: true });
const tracks = db
  .prepare("SELECT data,path FROM tracks WHERE path IS NOT NULL")
  .all()
  .map((r) => ({ ...JSON.parse(r.data), path: r.path }))
  .filter((t) => !t.demo);
db.close();
const lookup = new Map(tracks.map((t) => [t.id, t]));
const library = { get: (id) => lookup.get(id), source: (t) => t.path };
const counts = {};
const count = (k) => (counts[k] = (counts[k] || 0) + 1);
const examples = new Map();
const options = { bars: 8, tail: 8, sync: true, bass: true, nudge: 0 };
for (const a of tracks) {
  const b = compareTracks(tracks, a)[0]?.track;
  if (!b) continue;
  const p = transitionPlan(a, b, options);
  count(p.reason || "grid sync");
  if (!p.drop) count("no target");
  else if (p.dropAt < 0 || p.lead + p.dropAt >= p.total)
    count("target outside window");
  else count("target inside window");
  if (p.tail < 4) count("less than four seconds after fade");
  if (
    p.canSync &&
    p.drop &&
    p.tail > 5 &&
    p.ga.source === "Rekordbox" &&
    p.gb.source === "Rekordbox"
  ) {
    const k = [
      b.codec,
      p.speed > 1 ? "up" : p.speed === 1 ? "same" : "down",
    ].join(" ");
    if (
      !examples.has(k) ||
      Math.abs(p.speed - 1) > Math.abs(examples.get(k).p.speed - 1)
    )
      examples.set(k, { a, b, p });
  }
}
console.log(counts);
let rendered = 0;
for (const [k, { a, b, p }] of examples) {
  const res = new EventEmitter();
  res.setHeader = () => {};
  res.end = (buf) => {
    const y = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    assert.equal(y.length, 2 * Math.round(rate * p.total));
    assert.ok(y.every((v) => Number.isFinite(v) && Math.abs(v) < 0.981));
    const start =
      Math.round((p.lead + Math.max(p.duration, p.dropAt)) * rate) * 2;
    const window = y.subarray(start, start + rate * 4);
    assert.ok(
      window.some((v) => Math.abs(v) > 0.001),
      "No signal after fade and target",
    );
    rendered++;
  };
  await transition(library, { from: a.id, to: b.id, options }, res);
  console.log(k, p.speed.toFixed(4));
}
console.log("Rendered", rendered);
