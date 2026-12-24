import test from "node:test";
import assert from "node:assert/strict";
import { alikePairs, onePerSong, songGroups } from "../src/copies.mjs";

const song = (artist, title, duration = 200) => ({ artist, title, duration });
const together = (a, b, alike) => {
  const { group } = songGroups(
    [
      { id: "a", ...a },
      { id: "b", ...b },
    ],
    alike,
  );
  return group[0] === group[1];
};

test("File-name copies of a song count as one", () => {
  for (const [a, b] of [
    [song("RANZ", "Resuscitate"), song("Ranz", "Ranz - Resuscitate")],
    [song("STORMZY", "Vossi Bop"), song("STORMZY", "STORMZY - VOSSI BOP-1")],
    [song("Kung", "Jailbait"), song("Kung", "Kung - Jailbait [LP](1)")],
    [song("EPROM", "Daemon Veil"), song("EPROM, G Jones", "Daemon Veil")],
    [song("Nitepunk", "Rip", 185), song("Nitepunk", "Nitepunk - Rip", 190)],
    [song("LEWD", "06 SUBTRACT"), song("LEWD", "Subtract")],
    [song("Subp Yao", "Rattle"), song("Subp Yao", "Rattle (Master 02)")],
    [song("Coma Tek", "Geist"), song("Unknown artist", "Coma Tek - Geist")],
    [
      song("Moody Good", "Squeeky Clean"),
      song("Moody Good", "Squeeky Clean | SITE.COM"),
    ],
  ])
    assert.ok(together(a, b), `${a.title} / ${b.title}`);
});

test("Different songs and versions stay apart", () => {
  for (const [a, b] of [
    [song("A", "Intro"), song("B", "Intro")],
    [song("A", "Untitled"), song("A", "Untitled (2)", 260)],
    [song("A", "Part-1"), song("A", "Part-2", 240)],
    [song("A", "Night"), song("A", "Night (B Remix)")],
    [song("A", "Night"), song("A", "Night VIP")],
    [song("A", "24 Hours"), song("A", "Hours")],
    [song("A", "Part 1 (2)"), song("A", "Part 12", 300)],
    [
      song("V.A.", "V.A. - Lune (B Remix)"),
      song("V.A.", "V.A. - Lune (C Remix)"),
    ],
    [song("A", "Night (feat. B)"), song("A", "Night (feat. B) [C Remix]")],
    [
      song("A feat. B", "A feat. B - Koin"),
      song("A feat. B", "A feat. B - Impalas"),
    ],
  ])
    assert.ok(!together(a, b), `${a.title} / ${b.title}`);
});

test("Tracks that sound the same are copies whatever they're called", () => {
  const near = (e) => [Math.sqrt(1 - e * e), e];
  const item = (id, title, duration, vector) => ({
    id,
    title,
    duration,
    vector,
  });
  const pairs = (...items) => alikePairs(items).map((p) => p.sort().join(""));
  const same = [1, 0];
  assert.deepEqual(
    pairs(item("a", "BRENDAN", 169, same), item("b", "Mom Said", 169.1, same)),
    ["ab"],
  );
  // Another length, a short sample, no vector, or a different sound.
  assert.deepEqual(
    pairs(item("a", "x", 169, same), item("b", "y", 175, same)),
    [],
  );
  assert.deepEqual(pairs(item("a", "x", 5, same), item("b", "y", 5, same)), []);
  assert.deepEqual(pairs(item("a", "x", 169, same), item("b", "y", 169)), []);
  assert.deepEqual(
    pairs(item("a", "x", 169, same), item("b", "y", 169, near(0.3))),
    [],
  );
  // Close but not identical counts, unless one is another version.
  const close = near(0.1);
  assert.deepEqual(
    pairs(item("a", "x", 169, same), item("b", "x", 169, close)),
    ["ab"],
  );
  assert.deepEqual(
    pairs(item("a", "x", 169, same), item("b", "x Instrumental", 169, close)),
    [],
  );
  assert.ok(together(song("A", "One"), song("B", "Two"), [["a", "b"]]));
});

test("A ranked list keeps the best copy and drops the song it follows", () => {
  const songOf = new Map([
    ["a", 0],
    ["a2", 0],
    ["b", 1],
    ["b2", 1],
    ["c", 2],
  ]);
  const list = ["a2", "b2", "c", "b"].map((id) => ({ id }));
  assert.deepEqual(
    onePerSong(list, songOf, ["a"]).map((t) => t.id),
    ["b2", "c"],
  );
});

test("Sound comparisons are reused across title edits", async () => {
  const { alikeCandidates, pairsFrom } = await import("../src/copies.mjs");
  const close = [Math.sqrt(0.99), Math.sqrt(0.01)];
  const items = [
    { id: "a", title: "Song", duration: 200, vector: [1, 0] },
    { id: "b", title: "Song", duration: 200.5, vector: close },
  ];
  const candidates = alikeCandidates(items);
  assert.equal(candidates.length, 1);
  const titles = new Map(items.map((t) => [t.id, t.title]));
  assert.deepEqual(pairsFrom(candidates, (id) => titles.get(id)), alikePairs(items));
  // Renaming one to a remix separates close but not identical audio, without comparing again.
  titles.set("b", "Song (Remix)");
  assert.deepEqual(pairsFrom(candidates, (id) => titles.get(id)), []);
});
