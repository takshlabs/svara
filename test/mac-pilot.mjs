import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { demo, render } from "../server/demo.mjs";
import { Library } from "../server/library.mjs";
import { exportLibrary } from "../server/library-transfer.mjs";

const [home, mode = "import"] = process.argv.slice(2);
if (!home || !isAbsolute(home) || !["import", "restore", "restart", "resume"].includes(mode))
  throw Error("Provide an absolute QA folder and import, restart, resume, or restore mode.");

const helper = `
const assert = (ok, message) => { if (!ok) throw Error(message); };
const button = (name) => [...document.querySelectorAll("button")]
  .find((item) => item.textContent.trim() === name && !item.disabled);
async function waitFor(probe, label) {
  for (let tries = 0; tries < 100; tries++) {
    const failure = document.querySelector(".library-setup-error");
    if (failure?.textContent) throw Error(failure.textContent);
    const result = probe();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw Error("Timed out waiting for " + label);
}
async function api(path, data = {}) {
  const response = await fetch("/" + path, {
    method: "POST", headers: { "x-taal": "1" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || path + " failed");
  return result;
}
`;

if (mode === "resume") {
  const path = join(home, "Interrupted Mac fixture.wav");
  await writeFile(path, render({ ...demo().tracks[1], duration: 3 }));
  const library = new Library(join(home, "Svara data"));
  const { token } = await library.prepare([{ path }]);
  library.start({ token, selection: [0] });
  library.jobController.abort();
  while (library.job.busy) await delay(10);
  if (!library.job.paused) throw Error("Could not prepare the interrupted import.");
  library.db.close();
  await writeFile(join(home, "studio.js"), helper + `
(await waitFor(() => button("Resume import"), "Resume import")).click();
await waitFor(() => document.querySelector(".table.list")?.textContent.includes("Interrupted Mac fixture"), "the resumed track");
const library = await api("library");
assert(library.tracks.some(t => t.title === "Native pilot fixture"), "The previous track was lost");
assert(library.tracks.some(t => t.title === "Interrupted Mac fixture"), "The interrupted track was lost");
return "Native Mac resumed an interrupted import and kept the previous library.";
`);
} else if (mode === "restart") {
  await writeFile(join(home, "studio.js"), helper + `
await waitFor(() => document.querySelector(".table.list .trackrow"), "the imported library");
const library = await api("library");
assert(!library.setupPending && library.tracks.some(t => t.title === "Native pilot fixture"), "Imported track did not persist");
assert(library.lists.some(list => list.name === "Native QA set"), "Saved set did not persist");
return "Native Mac restart retained the imported playlist and saved set.";
`);
} else if (mode === "restore") {
  const source = new Library(join(home, "Backup source"));
  const track = { ...demo().tracks[0], demo: false };
  source.save(track);
  const { id } = track;
  source.mutate({ action: "save", list: {
    id: "svara-qa-restored", name: "Restored fixture set", kind: "set",
    chapters: [{ name: "Opening", ids: [id, id] }],
  } });
  const file = await exportLibrary(source, home, new AbortController().signal);
  source.db.close();
  await mkdir(join(home, "Pick"), { recursive: true });
  await writeFile(join(home, "Pick", "library-backup"), file);
  await writeFile(join(home, "studio.js"), helper + `
(await waitFor(() => button("Restore library backup"), "Restore library backup")).click();
await waitFor(() => document.querySelector(".table.list .trackrow"), "the restored library");
const library = await api("library");
const set = library.lists.find(list => list.name === "Restored fixture set");
assert(set?.chapters[0].ids.length === 2, "Restored set rows are missing");
return "Native Mac backup chooser and library restore passed.";
`);
} else {
  const music = join(home, "Music", "DJ fixtures");
  const exports = join(home, "Documents", "Library", "Exports");
  const manual = join(home, "Manual");
  for (const dir of [music, exports, manual, join(home, "Pick")])
    await mkdir(dir, { recursive: true });
  const audio = render({ ...demo().tracks[0], duration: 5 });
  const track = join(music, "Pilot track.wav");
  await writeFile(track, audio);
  const location = pathToFileURL(track).href.replaceAll("&", "&amp;");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS><PRODUCT Name="rekordbox"/><COLLECTION Entries="1">
<TRACK TrackID="1" Name="Native pilot fixture" Location="${location}" AverageBpm="121" Size="${audio.length}">
<TEMPO Inizio="0.05" Bpm="121" Metro="4/4" Battito="1"/>
<POSITION_MARK Type="4" Num="0" Start="0.2" End="0.8"/>
</TRACK></COLLECTION><PLAYLISTS><NODE Type="0" Name="ROOT">
<NODE Type="1" Name="Native pilot playlist" KeyType="0"><TRACK Key="1"/></NODE>
</NODE></PLAYLISTS></DJ_PLAYLISTS>`;
  await writeFile(join(exports, "Auto collection.xml"), xml);
  const manualExport = join(manual, "Manual collection.xml");
  await writeFile(manualExport, xml);
  await writeFile(join(home, "Pick", "rekordbox-xml"), manualExport);
  await writeFile(join(home, "Pick", "music-folder"), music);
  await writeFile(join(home, "studio.js"), helper + `
await waitFor(() => document.querySelector(".library-setup-content")?.textContent.includes("Auto collection.xml"), "automatic Rekordbox discovery");
const cancelled = await window.webkit.messageHandlers.pick.postMessage("files");
assert(Object.keys(cancelled).length === 0, "File chooser cancellation must return an empty selection");
(await waitFor(() => button("Choose XML"), "the XML chooser")).click();
await waitFor(() => document.querySelector(".library-setup-content")?.textContent.includes("Manual collection.xml"), "the manual XML selection");
(await waitFor(() => button("Choose folder"), "the folder chooser")).click();
await waitFor(() => document.querySelector(".library-setup-content")?.textContent.includes("DJ fixtures"), "the music folder selection");
(await waitFor(() => button("Review import"), "Review import")).click();
await waitFor(() => document.querySelector('[data-drawer="import"]')?.textContent.includes("Native pilot playlist"), "the reviewed Rekordbox playlist");
const confirm = await waitFor(() => button("Import 1 track"), "Import 1 track");
confirm.click();
confirm.click();
(await waitFor(() => button("Open library"), "Open library")).click();
await waitFor(() => document.querySelector(".table.list .trackrow")?.textContent.includes("Native pilot fixture"), "the imported track");
const library = await api("library");
const track = library.tracks.find(track => track.title === "Native pilot fixture");
assert(track.rekordbox.tempos[0].bpm === 121, "Beat grid did not import");
assert(track.cues[0].end === 0.8, "Loop did not import");
assert(Number.isFinite(track.audioProfile.integratedLufs), "Bundled audio analysis did not finish");
const media = await fetch("/audio?id=" + track.id, { headers: { Range: "bytes=0-31" } });
assert(media.status === 206 && (await media.arrayBuffer()).byteLength === 32, "Playback data did not stream");
await api("change", { action: "save", list: {
  id: "svara-qa-set", name: "Native QA set", kind: "set", chapters: [{ name: "Opening", ids: [track.id, track.id] }],
} });
const { url } = await api("library-backup");
const part = await fetch(url, { headers: { Range: "bytes=0-15" } });
assert(part.status === 206 && (await part.arrayBuffer()).byteLength === 16, "Could not read part of the backup");
const backup = await fetch(url);
assert(backup.ok && (await backup.blob()).size > 4096, "Backup did not download");
assert((await fetch(url, { method: "HEAD" })).ok, "Backup could not be opened again");
return "Native Mac activation, auto-scan, picker cancellation, XML and folder selection, repeated import confirmation, cues, audio, sets, and backup passed.";
`);
}
