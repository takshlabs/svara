import { clamp } from "../src/music.mjs";

export function energySignal(t) {
  // Combine mastering level, attack consistency and spectral balance.
  // Bound each term so isolated values cannot dominate the ranking.
  const loudness = clamp((t.db + 25) / 20, 0, 1);
  const pulse = clamp(t.pulse, 0, 1);
  const brightness = clamp(t.brightness / 0.65, 0, 1);
  const lowEnd = clamp(t.bottom / 0.8, 0, 1);
  return 0.46 * loudness + 0.21 * pulse + 0.18 * brightness + 0.15 * lowEnd;
}

export function energyRanks(tracks) {
  const sorted = tracks
    .filter((t) =>
      [t.db, t.pulse, t.brightness, t.bottom].every(Number.isFinite),
    )
    .map((t) => ({ id: t.id, raw: Math.round(energySignal(t) * 10000) }))
    .sort((a, b) => a.raw - b.raw);
  if (sorted.length < 50) return new Map();
  const ranks = new Map();
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end].raw === sorted[start].raw) end++;
    const energy = clamp(
      1 + Math.floor((10 * (start + end)) / (2 * sorted.length)),
      1,
      10,
    );
    for (let index = start; index < end; index++)
      ranks.set(sorted[index].id, energy);
    start = end;
  }
  return ranks;
}

export function calibrateCollection(lib, root) {
  const tracks = lib.db
    .prepare(
      "SELECT data,path FROM tracks WHERE json_extract(data,'$.sourceRoot')=?",
    )
    .all(root)
    .map((row) => ({ ...JSON.parse(row.data), path: row.path }));
  const ranks = energyRanks(tracks);
  for (const track of tracks) {
    if (track.edits?.includes("energy") || !ranks.has(track.id)) continue;
    const rank = ranks.get(track.id);
    if (rank !== track.energy || track.energySource !== "Collection rank") {
      lib.save({ ...track, energy: rank, energySource: "Collection rank" });
    }
  }
  return ranks.size;
}
