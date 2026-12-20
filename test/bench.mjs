import { Library } from "../server/library.mjs";
import { rank, arrange } from "../src/music.mjs";
import { demo } from "../server/demo.mjs";
const lib = new Library(process.env.TAAL_BENCH);
const samples = demo().tracks;
lib.setting("samples", false);
let start = performance.now();
lib.atomic(() => {
  for (let i = 0; i < 10000; i++)
    lib.save({
      ...samples[i % samples.length],
      title: "Track " + i,
      id: String(i),
      demo: false,
      path: "/tmp/" + i + ".wav",
    });
});
console.log("Insert 10000 tracks (ms)", Math.round(performance.now() - start));
start = performance.now();
const library = lib.library();
const str = JSON.stringify(library);
console.log(
  "Read and serialize (ms)",
  Math.round(performance.now() - start),
  "bytes",
  str.length,
);
const { tracks } = library;
start = performance.now();
rank(tracks, tracks[0]);
console.log("Rank (ms)", Math.round(performance.now() - start));
start = performance.now();
arrange(tracks.slice(0, 1000), "arc");
console.log("Arrange 1000 tracks (ms)", Math.round(performance.now() - start));
lib.db.close();
