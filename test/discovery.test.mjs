import assert from "node:assert/strict";
import test from "node:test";
import {
  bucketPoints,
  chartData,
  compareTracks,
  inRange,
  scaleDomain,
  tempoNote,
  ticks,
  zoomRange,
} from "../src/discovery.mjs";
import { demo } from "../server/demo.mjs";

test("Scatter groups coincident observations without losing any tracks", () => {
  const base = demo().tracks[0];
  const tracks = [
    base,
    { ...base, id: "duplicate" },
    { ...base, id: "unknown", bpm: 0 },
    { ...base, id: "other", bpm: 172 },
  ];
  const points = chartData(tracks, "bpm", "energy");
  assert.deepEqual(
    points.map((p) => p.id),
    [base.id, "duplicate", "other"],
  );
  assert.deepEqual(
    bucketPoints(points, (x, y) => [x, y], 8).map((b) => b.items.length),
    [2, 1],
  );
  const domain = {
    x: scaleDomain(points, "a", "bpm"),
    y: scaleDomain(points, "b", "energy"),
  };
  const zoom = zoomRange([points[0]], domain);
  assert.ok(inRange(points[1], zoom));
  assert.ok(!inRange(points[2], zoom));
  assert.ok(
    ticks(zoom.x, "bpm", 5).every((t) => t >= zoom.x[0] && t <= zoom.x[1]),
  );
});

test("Matching filters distinguish harmony, speed and energy direction", () => {
  const base = { ...demo().tracks[0], bpm: 174, key: "8A", energy: 5 };
  const higher = { ...base, id: "higher", bpm: 176, key: "9A", energy: 6 };
  const half = { ...base, id: "half", bpm: 87, key: "8A", energy: 4 };
  const far = { ...base, id: "far", bpm: 174, key: "3A", energy: 4 };
  const all = [base, higher, half, far];
  assert.deepEqual(
    compareTracks(all, base, "key", "rise").map((m) => m.track.id),
    ["higher"],
  );
  const drops = compareTracks(all, base, "tempo", "fall");
  assert.deepEqual(
    drops.map((m) => m.track.id),
    ["far"],
  );
  const halfMatch = compareTracks(all, base, "key", "fall")[0];
  assert.equal(tempoNote(halfMatch), "Double-time · No shift");
});
