import { pitch, note, cuesFor } from "../src/music.mjs";
const songs = `Solar Flare|Nora Voss|124|8A|7|Melodic House|Atmospheric|368
Tidal Drift|Elias North|122|9A|6|Deep House|Warm|327
Obsidian|Kairo & Lune|126|7A|8|Melodic Techno|Dark|411
Higher Ground|Amara Sol|125|8B|7|Organic House|Euphoric|382
Velvet Pulse|Juno Vale|120|6A|5|Deep House|Dreamy|345
Parallel Lines|Forma|128|10A|9|Techno|Intense|405
Lost in Transit|Orin West|123|8A|6|Progressive House|Atmospheric|356
Slow Motion|Mira Lane|118|5A|4|Downtempo|Dreamy|308
Night Bloom|Aven|126|9B|8|Melodic House|Euphoric|397
Fragments|Reiko Sato|124|11A|7|Breakbeat|Dark|332
Phase Shift|Kairo & Lune|130|12A|9|Techno|Intense|378
Oceans Apart|Tala Grey|121|7B|5|Organic House|Warm|422
Dust and Light|Noam|119|4A|5|Organic House|Dreamy|327
Cascades|Elias North|123|9A|7|Deep House|Atmospheric|353
Reverse Echo|Yara|127|10B|8|Tech House|Euphoric|316
Wild Signal|Forma|132|11A|9|Techno|Intense|352
Golden Hour|Amara Sol|117|6B|4|Downtempo|Warm|311
Morning Air|Mira Lane|116|7A|3|Downtempo|Dreamy|342
Luminous|Nora Voss|125|8A|8|Melodic House|Atmospheric|395
Atlas|Orin West|128|9A|8|Progressive House|Intense|419
Folding Space|Reiko Sato|134|1A|9|Breakbeat|Dark|388
Midnight Radio|Juno Vale|122|5A|6|Deep House|Dreamy|308
Inner City|Aven|126|8B|7|Tech House|Warm|371
Under the Sun|Tala Grey|120|6A|5|Organic House|Warm|392`;
const id = (n) => "demo-" + n;
function envelope(i, x) {
  const section = Math.floor(x * 24);
  return (
    (0.66 +
      0.15 * Math.sin(1.3 * section + i) +
      0.15 * Math.sin(3 * section + i * 4)) *
    (section === 0 || section >= 23
      ? 0.46
      : section === 6 + (i % 5) || section === 15 + (i % 4)
        ? 0.24
        : 1)
  );
}
export function demo() {
  const tracks = songs.split("\n").map((l, i) => {
    const [title, artist, b, k, e, genre, mood, d] = l.split("|");
    let rand = i + 10;
    const random = () => (rand = Math.imul(rand, 16807) >>> 0) / 4294967296;
    return {
      id: id(i),
      title,
      artist,
      bpm: +b,
      key: k,
      energy: +e,
      dance: Math.min(10, +e + (i % 3 === 2 ? -1 : 1)),
      genre,
      mood,
      duration: +d,
      fav: [1, 4, 8, 13, 19].includes(i),
      tags:
        i === 0
          ? ["Progressive", "Sunset", "Groovy"]
          : [
              ["Late night", "Driving"],
              ["Warm-up", "Deep"],
              ["Peak time", "Groovy"],
            ][i % 3],
      rating: 4,
      added: Date.now() - i * 100000,
      demo: true,
      seed: i,
      cues: cuesFor(+d, +b),
      wave: Array.from({ length: 768 }, (_, j) =>
        Math.round(envelope(i, j / 768) * 100 * (0.36 + 0.72 * random())),
      ),
    };
  });
  const lists = [
    "Sunset Sessions",
    "After Hours",
    "Warehouse 03",
    "Warm Up",
    "Peak Time",
    "Late Night Gems",
  ].map((name, i) => ({
    id: "set" + i,
    name,
    kind: i < 3 ? "set" : "playlist",
    demo: true,
    chapters: (i < 3 ? ["Opening", "Build", "Peak"] : ["Tracks"]).map(
      (n, j) => ({
        name: n,
        target: i < 3 ? 5 + 2 * j : 0,
        ids: Array.from({ length: i < 3 ? 4 : 7 + i }, (_, k) =>
          id((i * 5 + j * 4 + k) % 24),
        ),
      }),
    ),
  }));
  return { tracks, lists };
}
// Render repeating, key-specific phrases. Vary orchestration across the arrangement.
export function render(t) {
  const sr = 16000,
    beat = 60 / t.bpm,
    size = Math.round(sr * beat * 16);
  const root =
    55 * 2 ** ((pitch(note(t.key).replace(/m$/, "") || "A") - 9) / 12);
  const sin = Math.sin,
    tau = Math.PI * 2,
    i = t.seed;
  const interval = t.key.endsWith("A") ? 3 : 4;
  const bars = [0, interval, 7, 5, 12, 7, interval, 10];
  let state = i + 11;
  const loops = [0, 1, 2].map((variation) => {
    const loop = new Float32Array(size);
    for (let j = 0; j < size; j++) {
      const s = j / sr,
        b = s / beat,
        h = (b % 1) * beat,
        l = (b % 0.5) * beat;
      const noise = (state = Math.imul(state, 16807) >>> 0) / 2147483648 - 1;
      const kick =
        sin(tau * (51 * h + 2.9 * (1 - Math.exp(-42 * h)))) * Math.exp(-10 * h);
      const hat = noise * Math.exp(-85 * l) * (0.08 + (b % 1 > 0.5 ? 0.16 : 0));
      const clap = Math.floor(b) % 2 ? noise * Math.exp(-26 * h) * 0.2 : 0;
      const bass =
        sin(tau * root * (root < 40 ? 2 : 1) * s) *
        Math.min(1, h * 10) *
        Math.exp(-3 * h);
      const f =
        root * 8 * 2 ** (bars[(Math.floor(2 * b) + i + variation) % 8] / 12);
      const synth =
        (sin(tau * f * l) + 0.35 * sin(tau * f * 2.005 * l)) *
        Math.exp(-l * (8 + (i % 6))) *
        Math.min(1, 300 * l);
      const pad =
        [1, 2 ** (interval / 12), 1.5].reduce(
          (v, r) => v + sin(tau * root * r * 4 * s),
          0,
        ) * 0.046;
      loop[j] =
        ((variation === 2 ? 0 : 0.43 * kick + 0.21 * bass) +
          hat +
          clap +
          0.13 * synth +
          pad) *
        Math.min(1, j / 100, (size - j) / 100);
    }
    return loop;
  });
  const count = Math.round(sr * t.duration),
    wav = Buffer.alloc(44 + count * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(36 + count * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sr, 24);
  wav.writeUInt32LE(sr * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(count * 2, 40);
  for (let j = 0; j < count; j += size) {
    const gain = envelope(i, j / count),
      loop = loops[gain < 0.32 ? 2 : (j / size) % 2];
    for (let k = 0; k < size && j + k < count; k++)
      wav.writeInt16LE(
        Math.max(
          -32767,
          Math.min(
            32767,
            loop[k] * gain * 32000 * Math.min(1, (count - j - k) / sr),
          ),
        ),
        44 + 2 * (j + k),
      );
  }
  return wav;
}
