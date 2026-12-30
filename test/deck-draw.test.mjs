import test from "node:test";
import assert from "node:assert/strict";
import { DETAIL_CURVE, DETAIL_GAIN, STRIDE, columnColor, laneData, reduceColumns } from "../src/deck-draw.mjs";
import * as server from "../server/detail-wave.mjs";

const column = (peak, low, mid, high) => [peak, low, mid, high];
const bytes = (...columns) => Uint8Array.from(columns.flat());

test("the player reads detail bytes with the same gains and curve the server writes", () => {
  assert.deepEqual([...DETAIL_GAIN], [...server.DETAIL_GAIN]);
  assert.equal(DETAIL_CURVE, server.DETAIL_CURVE);
});

test("lane data prefers the detail measurement, then full-track colors, then amplitude", () => {
  const detail = { rate: 150, bytes: bytes(column(9, 9, 0, 0)) };
  assert.equal(laneData({ detail, rgb: bytes(column(1, 1, 1, 1)) }, 10).kind, "detail");
  const rgb = laneData({ rgb: bytes(column(1, 1, 1, 1), column(2, 2, 2, 2)) }, 4);
  assert.deepEqual([rgb.kind, rgb.bands, rgb.rate, rgb.columns], ["rgb", "share", 0.5, 2]);
  const wave = laneData({ wave: [50, 100, 200] }, 3);
  assert.deepEqual([wave.kind, wave.bands, [...wave.bytes].filter((_, i) => i % 4 === 0)], ["amplitude", null, [127, 255, 255]]);
  assert.equal(laneData({}, 3), null);
  assert.equal(laneData({ wave: [1] }, 0), null);
});

test("wide pixels keep the loudest column and sum band energy", () => {
  // 4 columns a second; 2 pixels a second: two columns per pixel.
  const data = laneData({ detail: { rate: 4, bytes: bytes(column(10, 10, 0, 0), column(200, 0, 200, 0), column(5, 0, 0, 5), column(0, 0, 0, 0)) } });
  const cols = reduceColumns(data, 0, 3, 2);
  assert.deepEqual([...cols.slice(0, 4)], [200, 10, 200, 0]);
  assert.ok(cols[4] > 0 && cols[5] > cols[4], "energy of both columns");
  assert.equal(cols[7], 2, "two data columns in the pixel");
  assert.deepEqual([...cols.slice(STRIDE, STRIDE + 4)], [5, 0, 0, 5]);
  assert.deepEqual([...cols.slice(2 * STRIDE)], [0, 0, 0, 0, 0, 0, 0, 0], "past the end stays empty");
});

test("narrow pixels repeat their column and time before 0 stays empty", () => {
  const data = laneData({ detail: { rate: 1, bytes: bytes(column(100, 100, 0, 0), column(50, 0, 50, 0)) } });
  const cols = reduceColumns(data, -2, 6, 2);
  const peaks = Array.from({ length: 6 }, (_, j) => cols[j * STRIDE]);
  assert.deepEqual(peaks, [0, 0, 100, 100, 50, 50]);
});

test("a pure band colors its pixel red, green or blue", () => {
  const color = (low, mid, high) => {
    const data = laneData({ detail: { rate: 1, bytes: bytes(column(255, low, mid, high)) } });
    const match = columnColor(reduceColumns(data, 0, 1, 1), 0, "level", false).match(/\d+/g).map(Number);
    return match.indexOf(Math.max(...match));
  };
  assert.equal(color(255, 0, 0), 0);
  assert.equal(color(0, 255, 0), 1);
  assert.equal(color(0, 0, 255), 2);
});
