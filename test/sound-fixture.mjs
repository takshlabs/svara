// A library whose DJ follows sound: 200 tracks in ten groups that sound alike, and
// ten playlists that each stay within one group whatever the key or tempo. Shared
// by test/learn.test.mjs and test/match-rules-ui.mjs.
import { Library } from "../server/library.mjs";
import { encodeVector, soundModel } from "../src/sound.mjs";

export const track = (id, bpm, key, extra = {}) => ({
  id,
  title: "T" + id,
  artist: "A",
  bpm,
  key,
  bpmSource: "Rekordbox",
  keySource: "Rekordbox",
  energy: 5,
  dance: 5,
  mood: "Dark",
  genre: "Bass",
  ...extra,
});

// A seeded random number generator, so the fixture is the same every run.
function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

// 200 tracks in ten groups that sound alike; ten playlists that each stay within
// one group, whatever the key or tempo. Svara's own score can't hear that; the
// learned sound weight can. With gaps, every seventh track has no sound vector.
export function soundDj({ gaps = false } = {}) {
  const r = random(7);
  const tempos = [100, 128, 140, 174];
  const tracks = [];
  for (let i = 0; i < 200; i++) {
    const group = i % 10;
    const vector = unit(
      Array.from({ length: 10 }, (_, d) => (d === group ? 1 : 0) + r() * 0.3),
    );
    tracks.push(
      track(
        "t" + i,
        tempos[Math.floor(r() * 4)] + Math.round((r() - 0.5) * 4),
        1 + Math.floor(r() * 12) + (r() < 0.5 ? "A" : "B"),
        {
          energy: 1 + Math.floor(r() * 10),
          ...(gaps && i % 7 === 0 ? {} : { vector }),
        },
      ),
    );
  }
  const lists = [];
  for (let p = 0; p < 10; p++) {
    const pool = tracks.filter((_, i) => i % 10 === p);
    const ids = [];
    while (ids.length < 12) {
      const t = pool[Math.floor(r() * pool.length)];
      if (!ids.includes(t.id)) ids.push(t.id);
    }
    lists.push({ name: "Set " + p, chapters: [{ ids }] });
  }
  lists.push({
    name: "Everything",
    chapters: [{ ids: tracks.map((t) => t.id) }],
  });
  return { tracks, lists };
}

function unit(v) {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}

// Save the fixture into a Svara library folder, vectors stored as Svara stores
// them (the track's sound field).
export function seedSoundDj(dir, extra = () => ({})) {
  const lib = new Library(dir);
  const { tracks, lists } = soundDj();
  lib.atomic(() => {
    for (const { vector, ...t } of tracks)
      lib.save({
        ...t,
        ...extra(t),
        path: dir + "/" + t.id + ".wav",
        sound: { model: soundModel, v: encodeVector(vector) },
      });
    for (const l of lists)
      lib.saveList({ id: "l-" + l.name, kind: "playlist", folders: [], ...l });
  });
  return lib;
}
