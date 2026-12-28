import test from "node:test";
import assert from "node:assert/strict";
import { parseQuery, inRange, extendSelection } from "../src/workspace.mjs";

test("combine ordinary terms with exact key and inclusive tempo", () => {
  const q = parseQuery("l'été key:9a BPM:170-176");
  assert.equal(q.text.trim(), "l'été");
  for (const bpm of [170, 173, 176]) assert.ok(inRange({ key: "9A", bpm }, q));
  for (const bpm of [169, 177, null])
    assert.ok(!inRange({ key: "9A", bpm }, q));
  assert.ok(!inRange({ key: "9B", bpm: 170 }, q));
  assert.ok(inRange({}, parseQuery("radio")));
  assert.equal(parseQuery("bpm:fast").text, "bpm:fast");
});
test("extend a range, toggle items, keep the order and skip duplicates", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual(extendSelection(["d"], ids, "c", "a", { shiftKey: true }), [
    "d",
    "a",
    "b",
    "c",
  ]);
  assert.deepEqual(
    extendSelection(["a", "b"], ids, null, "a", { metaKey: true }),
    ["b"],
  );
  assert.deepEqual(extendSelection([], ids, null, "c", { shiftKey: true }), [
    "c",
  ]);
});
