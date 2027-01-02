import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chromium, webkit } from "playwright";

const folder = join(homedir(), "Documents", "TKZ-Main", "TKZ-downloads",
  "ALIX PEREZ - Alix Perez - Sabotage LP");
const files = (await readdir(folder)).filter(name => name.endsWith(".flac")).sort();
assert.equal(files.length, 3, "The real-track QA folder must contain three FLAC files.");
const home = await mkdtemp(join(tmpdir(), "srava-waveform-"));
const pickerToken = process.platform === "darwin" ? "waveform-playback-test" : "";
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: {
    ...process.env,
    PORT: "0",
    SVARA_CLOUD_URL: "",
    TAAL_HOME: home,
    TAAL_MAC_PICKER_TOKEN: pickerToken,
    TAAL_REKORDBOX_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
const exited = once(server, "exit");
const run = promisify(execFile);
const engine = process.env.WEBKIT ? webkit : chromium;
const probeNative = engine === webkit && process.platform === "darwin";
let browser;

function smooth(samples) {
  let sum = 0;
  return Float32Array.from(samples, (value, i) => {
    sum += value - (i >= 24 ? samples[i - 24] : 0);
    return sum / 24;
  });
}

// Check the decoded audio against the corresponding samples in the source file.
// The search allows for the delay between the media clock and the audio graph.
async function matchSamples(track, { samples: captured, rate, time }) {
  const start = Math.max(0, time - 0.55);
  const { stdout } = await run("ffmpeg", [
    "-v", "error", "-ss", String(start), "-i", track.path,
    "-t", "0.75", "-af", "pan=mono|c0=c0", "-ar", String(rate), "-f", "f32le", "pipe:1",
  ], { encoding: "buffer" });
  // Reduce the effect of resampling and codec differences on the match.
  const samples = smooth(captured);
  const reference = smooth(new Float32Array(stdout.buffer, stdout.byteOffset, stdout.length / 4));
  let best = 0;
  for (let offset = 0; offset + samples.length <= reference.length; offset++) {
    let cross = 0, captured = 0, original = 0;
    for (let i = 24; i < samples.length; i += 8) {
      const a = samples[i], b = reference[offset + i];
      cross += a * b;
      captured += a * a;
      original += b * b;
    }
    if (captured && original)
      best = Math.max(best, cross / Math.sqrt(captured * original));
  }
  return best;
}

async function checkNativeWebKit(url, tracks) {
  const executable = join(home, "mac-waveform-probe");
  await run("swiftc", ["-module-cache-path", join(tmpdir(), "svara-swift"),
    "test/mac-waveform-probe.swift", "-o", executable], { timeout: 60000 });
  const trackData = JSON.stringify(tracks.map(({ id, duration }) => ({ id, duration })));
  const { stdout } = await run(executable, [url, trackData], { timeout: 75000, maxBuffer: 2 * 1024 * 1024 })
    .catch(error => {
      throw new Error(`The native playback probe failed (${error.code ?? error.signal}). ${error.stderr}`);
    });
  for (const { id, target, snapshots } of JSON.parse(stdout)) {
    const track = tracks.find(item => item.id === id);
    const best = Math.max(...await Promise.all(snapshots.map(sample => matchSamples(track, sample))));
    assert.ok(best > 0.95, `Native ${track.title} seek to ${target.toFixed(2)} s: source audio correlation ${best.toFixed(3)}`);
  }
  console.log("Native Mac player: decoded audio matches the source across the Cape Reinga drop and track switches.");
}

try {
  const url = await Promise.race([
    once(server.stdout, "data").then(([data]) => String(data).trim()),
    exited.then(() => assert.fail("The test server did not start.")),
  ]);
  browser = await engine.launch();
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const mediaResponses = [];
  page.on("response", result => {
    const path = new URL(result.url()).pathname;
    if (path === "/audio" || path === "/preview")
      mediaResponses.push([path, result.status(), result.headers()["content-type"]]);
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const dock = page.getByRole("contentinfo", { name: "Transport Dock" });
  const wave = dock.getByRole("slider", { name: "Track position", exact: true });
  const overview = dock.locator(".deck-overview canvas");
  const audio = page.locator("audio");

  if (pickerToken) {
    // Supply the native picker's result. Keep the server import and analysis active.
    await page.route("**/pick", route => route.continue({
      headers: { ...route.request().headers(), "x-taal-picker-token": pickerToken },
      postData: JSON.stringify({ ...route.request().postDataJSON(), paths: [folder] }),
    }));
  } else if (process.platform === "win32") {
    await page.route("**/library", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), picker: false } });
    });
  }
  await page.goto(url);
  if (pickerToken) await button("Choose folder").click();
  else await page.getByLabel("Choose music files").setInputFiles(files.map(name => join(folder, name)));
  await button("Review import").click();
  await button("Import 3 tracks").click();
  await button("New set").waitFor({ timeout: 120000 });
  await button("Open library").click();
  await wave.waitFor();

  const response = await page.request.post(url + "/library", { headers: { "X-Taal": "1" } });
  assert.ok(response.ok());
  const { tracks } = await response.json();
  assert.equal(tracks.length, files.length);
  for (const track of tracks) assert.ok(!track.demo && track.rgbOverview && track.duration > 0);
  await page.waitForFunction(ids => ids.includes(document.querySelector("audio")?.dataset.id),
    tracks.map(track => track.id));
  console.log(`${engine.name()}: imported and analyzed ${tracks.length} real tracks.`);
  const track = tracks.find(item => item.title === "Cape Reinga");
  if (probeNative)
    await checkNativeWebKit(url, [track, ...tracks.filter(item => item.id !== track.id)]);

  // On macOS, use the native probe for the audio samples and the browser for
  // pointer interactions. Playwright's headless WebKit output can differ from WKWebView.
  await audio.evaluate((element, capture) => {
    window.qaAudio = { starts: [] };
    element.addEventListener("playing", () => window.qaAudio.starts.push(element.currentTime));
    if (!capture) {
      element.muted = true;
      return;
    }
    const context = new AudioContext({ sampleRate: 44100 });
    const source = context.createMediaElementSource(element);
    const analyser = context.createAnalyser();
    const silent = context.createGain();
    silent.gain.value = 0;
    analyser.fftSize = 4096;
    const channels = context.createChannelSplitter(2);
    source.connect(channels);
    channels.connect(analyser, 0);
    analyser.connect(silent).connect(context.destination);
    Object.assign(window.qaAudio, { context, analyser });
    document.addEventListener("click", () => context.resume(), { capture: true });
  }, !probeNative);

  async function point(surface, fraction) {
    await surface.scrollIntoViewIfNeeded();
    const box = await surface.boundingBox();
    assert.ok(box?.width > 0);
    const x = Math.round(box.x + fraction * box.width);
    const y = Math.round(box.y + box.height * 0.65);
    await page.mouse.move(x, y);
    return { x, y, fraction: (x - box.x) / box.width };
  }

  async function capturePlayback(start) {
    const waitUntil = time => page.waitForFunction(seconds => {
      const player = document.querySelector("audio");
      return !player.paused && !player.seeking && player.currentTime >= seconds;
    }, time);
    if (probeNative) {
      await waitUntil(start + 0.55);
      return [];
    }
    const snapshots = [];
    for (const elapsed of [0.55, 0.75, 0.95, 1.2]) {
      await waitUntil(start + elapsed);
      snapshots.push(await audio.evaluate(element => {
        const { analyser, context } = window.qaAudio;
        const samples = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(samples);
        return { samples: Array.from(samples.subarray(-2048)), rate: context.sampleRate, time: element.currentTime };
      }));
    }
    return snapshots;
  }

  async function startsAt(track, seconds, label, action) {
    await page.evaluate(() => { window.qaAudio.starts.length = 0; });
    await action();
    try {
      await page.waitForFunction(id => {
        const player = document.querySelector("audio");
        return player.dataset.id === id && window.qaAudio.starts.length && !player.seeking;
      }, track.id);
    } catch (error) {
      const state = await audio.evaluate(player => ({
        src: player.getAttribute("src"), error: player.error?.message, time: player.currentTime,
        paused: player.paused, aac: player.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
      }));
      throw new Error(`${label}: playback did not start (${JSON.stringify(state)}). Media responses ${JSON.stringify(mediaResponses)}`, { cause: error });
    }
    const first = await page.evaluate(() => window.qaAudio.starts[0]);
    assert.ok(Math.abs(first - seconds) < 0.12, `${label}: started at ${first} s, expected ${seconds} s`);
    const snapshots = await capturePlayback(first);
    await dock.getByRole("button", { name: "Pause", exact: true }).click();
    if (snapshots.length) {
      const best = Math.max(...await Promise.all(snapshots.map(sample => matchSamples(track, sample))));
      assert.ok(best > 0.65, `${label}: source audio correlation ${best.toFixed(3)}`);
    }
    console.log(`${engine.name()}: ${label} passed at ${seconds.toFixed(2)} s.`);
  }

  async function checkSeek(track, seconds, tolerance = 0.025) {
    try {
      await page.waitForFunction(({ id, seconds, tolerance }) => {
        const player = document.querySelector("audio");
        return player.dataset.id === id && player.paused && !player.seeking &&
          Math.abs(player.currentTime - seconds) < tolerance;
      }, { id: track.id, seconds, tolerance });
    } catch (error) {
      const time = await audio.evaluate(player => player.currentTime);
      throw new Error(`The waveform selected ${seconds} s, but the player reached ${time} s.`, { cause: error });
    }
  }

  const firstId = await audio.getAttribute("data-id");
  if (firstId !== track.id)
    await page.locator(`[data-track-id="${track.id}"]`).click();
  const full = await point(overview, 0.34);
  const fullTime = full.fraction * track.duration;
  await page.mouse.click(full.x, full.y);
  await checkSeek(track, fullTime);
  await page.waitForFunction(x =>
    Math.abs(document.querySelector(".deck-head").getBoundingClientRect().x + 1 - x) < 1, full.x);
  await startsAt(track, fullTime, "Full waveform", () => dock.getByRole("button", { name: "Play", exact: true }).click());
  if (probeNative) assert.match(await audio.getAttribute("src"), /[?&]format=alac(?:&|$)/);

  // Cape Reinga has little bass before 1:22 and a sustained bass line after it.
  // Keep playback active while seeking from the buildup to the reported point.
  const buildup = await point(overview, 76 / track.duration);
  await page.mouse.click(buildup.x, buildup.y);
  await dock.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => {
    const player = document.querySelector("audio");
    return !player.paused && !player.seeking && player.currentTime > 76.3;
  });
  const drop = await point(overview, 88.3 / track.duration);
  await page.mouse.click(drop.x, drop.y);
  const snapshots = await capturePlayback(drop.fraction * track.duration);
  await dock.getByRole("button", { name: "Pause", exact: true }).click();
  if (snapshots.length) {
    const dropMatch = Math.max(...await Promise.all(snapshots.map(sample => matchSamples(track, sample))));
    assert.ok(dropMatch > 0.65, `Cape Reinga at 1:28.3: decoded drop correlation ${dropMatch.toFixed(3)}`);
  }
  console.log(`${engine.name()}: Cape Reinga buildup-to-drop seek passed.`);

  // Drag the point under the close-up cursor to the fixed needle at 25%.
  await point(wave, 0.5);
  await button("Zoom: 8 bars").click();
  await button("Zoom: 16 bars").waitFor();
  const zoom = await point(wave, 0.59);
  const tip = page.locator(".deck-tip:visible");
  await tip.waitFor();
  const [minutes, seconds] = (await tip.innerText())
    .split(" · ")[0].split(":").map(Number);
  const [left, right] = await overview.evaluate(el =>
    ["--view-start", "--view-end"].map(name => parseFloat(el.parentElement.style.getPropertyValue(name)) / 100));
  const zoomTime = (left + zoom.fraction * (right - left)) * track.duration;
  assert.ok(Math.abs(minutes * 60 + seconds - zoomTime) < 0.11);
  const lane = await wave.boundingBox();
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width * 0.25, zoom.y, { steps: 5 });
  await page.mouse.up();
  await checkSeek(track, zoomTime, 0.075);
  await startsAt(track, zoomTime, "Close-up waveform drag", () => dock.getByRole("button", { name: "Play", exact: true }).click());

  // A held lane must stop the media clock, even before the pointer moves.
  const playButton = dock.getByRole("button", { name: "Play", exact: true });
  const pauseButton = dock.getByRole("button", { name: "Pause", exact: true });
  await playButton.click();
  await pauseButton.waitFor();
  const grab = await point(wave, 0.55);
  await page.mouse.down();
  const frozen = await audio.evaluate(a => {
    window.qaAudio.seeks = 0;
    a.addEventListener("seeking", () => window.qaAudio.seeks++);
    return a.currentTime;
  });
  await page.waitForTimeout(350);
  await checkSeek(track, frozen);
  const dx = 64;
  await page.mouse.move(grab.x - dx, grab.y, { steps: 18 });
  await checkSeek(track, frozen);
  assert.equal(await page.evaluate(() => window.qaAudio.seeks), 0);
  const destination = frozen + dx / lane.width * (right - left) * track.duration;
  await page.waitForFunction(time => Math.abs(+document.querySelector(".deck-lane")
    .getAttribute("aria-valuenow") - time) <= 0.51, destination);
  await startsAt(track, destination, "Hold and release during playback", () => page.mouse.up());
  assert.equal(await page.evaluate(() => window.qaAudio.seeks), 1);
  const parked = await audio.evaluate(a => a.currentTime);
  await page.mouse.down();
  await page.mouse.move(grab.x, grab.y);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await checkSeek(track, parked);

  // A stationary hold must resume without a seek.
  await playButton.click();
  await pauseButton.waitFor();
  await point(wave, 0.5);
  await page.mouse.down();
  const held = await audio.evaluate(a => a.currentTime);
  await page.waitForTimeout(300);
  await checkSeek(track, held);
  await page.mouse.up();
  await pauseButton.waitFor();
  await page.waitForFunction(t => document.querySelector("audio").currentTime > t + 0.15, held);
  await pauseButton.click();
  assert.equal(await page.evaluate(() => window.qaAudio.seeks), 1);

  const [next, last] = tracks.filter(item => item.id !== track.id);
  const signal = (item, type) => page.locator(`[data-track-id="${item.id}"] .${type} svg`);
  await button("Table").click();
  const row = await point(signal(next, "col-signal"), 0.48);
  await startsAt(next, row.fraction * next.duration, "Row waveform on another track", () => page.mouse.click(row.x, row.y));

  await button("Grid").click();
  const vinyl = await point(signal(last, "vinyl-signal"), 0.83);
  await startsAt(last, vinyl.fraction * last.duration, "Vinyl waveform on another track", () => page.mouse.click(vinyl.x, vinyl.y));

  const details = page.getByRole("complementary", { name: "Track details" });
  if (!(await details.isVisible())) await button("Toggle track details").click();
  const tools = details.locator(".overview-tools");
  if (await tools.getAttribute("open") === null) await tools.locator("summary").click();
  const inspector = details.getByRole("button", { name: "Seek track", exact: true });
  const ribbon = await point(inspector.locator("svg"), 0.58);
  await startsAt(last, ribbon.fraction * last.duration, "Inspector waveform", () => page.mouse.click(ribbon.x, ribbon.y));

  await button("Table").click();
  // Exercise the actual conversion and playback path after a source error.
  await page.route(request => request.pathname === "/audio" && request.searchParams.get("id") === next.id,
    route => route.fulfill({ status: 404, body: "" }));
  const fallback = await point(signal(next, "col-signal"), 0.67);
  await startsAt(next, fallback.fraction * next.duration, "Row waveform with AAC fallback",
    () => page.mouse.click(fallback.x, fallback.y));
  assert.equal(await audio.getAttribute("src"), "/preview?id=" + next.id);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
  await exited;
  await rm(home, { recursive: true, force: true });
}
