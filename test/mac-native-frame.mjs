import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { decodeCanonicalPCM } from "../server/canonical-pcm.mjs";
import { Library } from "../server/library.mjs";
import { formats } from "../server/processes.mjs";
import { checkStudio } from "./mac-transport-studio.mjs";

assert.equal(process.platform, "darwin", "Run the Core Audio output proof on a Mac.");
const run = promisify(execFile);
const folder = join(homedir(), "Documents", "TKZ-Main", "TKZ-downloads",
  "ALIX PEREZ - Alix Perez - Sabotage LP");
const home = await mkdtemp(join(tmpdir(), "srava-native-frame-"));
const channels = 2;
const targetMs = 88300;
const toleranceMs = 2;

function floats(bytes) {
  assert.equal(bytes.length % (channels * 4), 0, "Expected complete stereo Float32 frames.");
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

function words(samples) {
  return new Uint32Array(samples.buffer, samples.byteOffset, samples.length);
}

async function importTracks(path, skewDuration = false) {
  const library = new Library(path);
  try {
    const review = await library.prepare([{ path: folder, role: "music" }]);
    assert.deepEqual(review.errors, []);
    assert.equal(review.entries.length, 3, "Import the three real Alix Perez tracks.");
    library.start({ token: review.token, selection: [0, 1, 2], setup: true });
    const deadline = Date.now() + 120000;
    while (library.job.busy && Date.now() < deadline) await setTimeout(200);
    assert.equal(library.job.busy, false, "Track import did not finish.");
    assert.deepEqual(library.job.errors, []);
    const { tracks } = library.library();
    assert.equal(tracks.length, 3);
    const track = tracks.find(item => item.title === "Cape Reinga" && !item.demo);
    assert.ok(track, "The temporary library must contain Cape Reinga.");
    if (skewDuration) {
      // Deliberately make the stored duration disagree with the PCM frame count.
      track.duration += 17;
      library.save({ ...library.get(track.id), duration: track.duration });
    }
    return tracks;
  } finally {
    library.db.close();
  }
}

async function buildProbe() {
  const bundle = join(home, "Srava Native Frame Proof.app", "Contents");
  const binary = join(bundle, "MacOS", "SravaNativeFrameProof");
  await mkdir(join(bundle, "MacOS"), { recursive: true });
  await writeFile(join(bundle, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>SravaNativeFrameProof</string>
<key>CFBundleIdentifier</key><string>com.takshlabs.svara.native-frame-proof</string>
<key>CFBundleName</key><string>Srāva Native Frame Proof</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSAudioCaptureUsageDescription</key><string>Verify the audio output of the Srāva proof process.</string>
</dict></plist>`);
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  await run("swiftc", [
    "-O", "-module-cache-path", join(tmpdir(), "svara-swift"), "-target", `${arch}-apple-macosx14.2`,
    "desktop/audio/NativePCMWindow.swift", "test/mac-native-frame-probe.swift", "-o", binary,
  ], { timeout: 90000 });
  await run("codesign", ["--force", "--sign", "-", join(bundle, "..")]);
  return binary;
}

async function referencePCM(source, from, to) {
  // Read the original independently. Trim by decoded sample count after
  // opening the input. An approximate FLAC seek must not set the reference.
  const { stdout } = await run("ffmpeg", [
    "-v", "error", "-nostdin", "-protocol_whitelist", "file", "-format_whitelist", formats,
    "-i", source, "-map", "0:a:0", "-af", `atrim=start_sample=${from}:end_sample=${to}`,
    "-f", "f32le", "pipe:1",
  ], { encoding: "buffer", timeout: 30000 });
  return floats(stdout);
}

function withRamps(samples, padding, fade) {
  const frames = samples.length / channels;
  const padded = new Float32Array(samples.length + padding * channels * 2);
  for (let frame = 0; frame < frames; frame++) {
    const distance = Math.min(frame, frames - frame - 1);
    const gain = distance >= fade ? 1 : (1 - Math.cos(Math.PI * distance / fade)) / 2;
    for (let channel = 0; channel < channels; channel++)
      padded[(padding + frame) * channels + channel] = samples[frame * channels + channel] * gain;
  }
  return padded;
}

async function atDeviceRate(samples, sourceRate, deviceRate, name) {
  if (sourceRate === deviceRate) return samples;
  const input = join(home, name);
  await writeFile(input, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
  const { stdout } = await run("ffmpeg", [
    "-v", "error", "-nostdin", "-f", "f32le", "-ar", String(sourceRate), "-ac", String(channels),
    "-i", input, "-ar", String(deviceRate), "-f", "f32le", "pipe:1",
  ], { encoding: "buffer" });
  return floats(stdout);
}

function firstSignal(samples) {
  const sample = samples.findIndex(value => Math.abs(value) > 0.001);
  return sample < 0 ? -1 : Math.floor(sample / channels);
}

function compareOutput(captured, reference, rate, paddingMs) {
  const capturedStart = firstSignal(captured);
  const referenceStart = firstSignal(reference);
  assert.ok(capturedStart >= 0, "Core Audio recorded silence. Check the proof app's system audio permission.");
  assert.ok(referenceStart >= 0, "The reference window must include audio.");
  const onsetOffset = capturedStart - referenceStart;
  const first = Math.round(rate * (paddingMs + 20) / 1000);
  const last = first + Math.round(rate * 0.22);
  const search = Math.ceil(rate * 0.012);
  let best = { score: -1, offset: onsetOffset };
  for (let offset = onsetOffset - search; offset <= onsetOffset + search; offset++) {
    if (first + offset < 0 || (last + offset) * channels > captured.length) continue;
    const score = stereoCorrelation(captured, reference, offset, first, last, 3);
    if (score > best.score) best = { score, offset };
  }
  return {
    correlation: best.score,
    alignmentMs: (best.offset - onsetOffset) * 1000 / rate,
  };
}

function stereoCorrelation(captured, reference, offset, first, last, stride) {
  let score = 1;
  for (let channel = 0; channel < channels; channel++) {
    let cross = 0, capturedPower = 0, referencePower = 0;
    for (let frame = first; frame < last; frame += stride) {
      const a = captured[(frame + offset) * channels + channel];
      const b = reference[frame * channels + channel];
      cross += a * b;
      capturedPower += a * a;
      referencePower += b * b;
    }
    score = Math.min(score, cross / (Math.sqrt(capturedPower * referencePower) || 1));
  }
  return score;
}

// The active seek includes a release ramp from another passage. Find both
// portions of the same capture independently, in their playback order.
function findPassage(captured, reference, rate, from, to) {
  const first = Math.round(rate * 0.020);
  const last = first + Math.round(rate * 0.22);
  const end = Math.min(to, captured.length / channels - last);
  let best = { score: -1, offset: from };
  for (let offset = from; offset <= end; offset += 8) {
    const score = stereoCorrelation(captured, reference, offset, first, last, 12);
    if (score > best.score) best = { score, offset };
  }
  const center = best.offset;
  for (let offset = Math.max(from, center - 8); offset <= Math.min(end, center + 8); offset++) {
    const score = stereoCorrelation(captured, reference, offset, first, last, 3);
    if (score > best.score) best = { score, offset };
  }
  assert.ok(best.score > 0.98, `The active seek capture did not contain the selected passage. ${JSON.stringify(best)}`);
  return best;
}

async function referenceWave(track) {
  const path = join(home, "reference-wave.pcm");
  await run("ffmpeg", ["-v", "error", "-nostdin", "-i", track.path,
    "-map", "0:a:0", "-f", "f32le", path], { timeout: 30000 });
  const samples = floats(await readFile(path));
  await rm(path);
  const sampleRate = 44100;
  const framesPerColumn = 294;
  const totalFrames = samples.length / channels;
  const levels = new Float32Array(Math.ceil(totalFrames / framesPerColumn));
  for (let column = 0; column < levels.length; column++) {
    const from = column * framesPerColumn * channels;
    const to = Math.min(from + framesPerColumn * channels, samples.length);
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(samples[i]));
    levels[column] = peak;
  }
  const scalePeaks = levels.filter((_, i) => i % Math.floor(levels.length / 4000) === 0).sort();
  const scale = scalePeaks[Math.floor((scalePeaks.length - 1) * 0.997)];
  const peaks = Uint8Array.from(levels, peak => Math.round(255 * Math.min(1, peak / scale) ** 0.8));
  return { sampleRate, totalFrames, framesPerColumn, peaks: Buffer.from(peaks).toString("base64") };
}

async function runStudio() {
  const bundle = join(home, "Srāva Transport QA.app");
  await cp("Srāva.app", bundle, { recursive: true });
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const binary = join(bundle, "Contents", "MacOS", "Svara");
  const [probe] = await Promise.all([
    buildProbe(),
    run("swiftc", ["-O", "-D", "TAAL_MAC_QA", "-module-cache-path", join(tmpdir(), "svara-swift"),
      "-target", `${arch}-apple-macosx14.0`, "desktop/main.swift", "desktop/audio/MacTransport.swift",
      "desktop/audio/MacPCMSource.swift", "-o", binary], { timeout: 90000 }),
  ]);
  await run("codesign", ["--force", "--sign", "-", bundle]);
  for (const mode of ["native", "web"]) {
    const fixture = join(home, mode);
    await mkdir(fixture);
    const tracks = await importTracks(join(fixture, "Svara data"), mode === "native");
    const trackData = tracks.map(({ id, duration, title, bpm }) => ({ id, duration, title, bpm }));
    const wave = mode === "native" ? await referenceWave(tracks.find(t => t.title === "Cape Reinga")) : null;
    await writeFile(join(fixture, "studio.js"),
      `return (${checkStudio.toString()})(${JSON.stringify(trackData)}, ${JSON.stringify(wave)});`);
    const appEnv = { ...process.env, SVARA_CLOUD_URL: "", TAAL_REKORDBOX_DISCOVERY: "0" };
    if (mode === "native") delete appEnv.SVARA_MAC_AUDIO;
    else appEnv.SVARA_MAC_AUDIO = "web";
    const app = spawn(binary, ["--smoke-test", "--studio-smoke", fixture], {
      env: appEnv,
      stdio: ["ignore", "inherit", "inherit"],
    });
    const exit = once(app, "exit");
    const capturedFile = join(fixture, "captured.pcm");
    try {
      const capture = mode === "native"
        ? run(probe, ["--process", String(app.pid), capturedFile, join(fixture, "capture-ready")], { timeout: 60000 })
        : Promise.resolve(null);
      const [[code, signal], recorded] = await Promise.all([exit, capture]);
      assert.equal(code, 0, `The ${mode} app test failed (${signal ?? code}).`);
      if (recorded) {
        const { device, captureRate } = JSON.parse(recorded.stdout);
        const cape = tracks.find(track => track.title === "Cape Reinga");
        const rate = 44100;
        const firstFrame = Math.round(targetMs * rate / 1000);
        const frames = Math.round(rate * 0.32);
        const fade = Math.round(rate * 0.004);
        const early = Math.round(rate * 0.01);
        const original = await referencePCM(cape.path, firstFrame - early, firstFrame + frames);
        const captured = floats(await readFile(capturedFile));
        const expected = withRamps(original.subarray(early * channels), 0, fade);
        const expectedOutput = await atDeviceRate(expected, rate, captureRate, "deck-expected.pcm");
        const match = compareOutput(captured, expectedOutput, captureRate, 0);
        assert.ok(match.correlation > 0.995 && Math.abs(match.alignmentMs) < toleranceMs,
          `The deck output differs from the waveform selection. ${JSON.stringify(match)}`);
        const wrong = withRamps(original.subarray(0, frames * channels), 0, fade);
        const wrongOutput = await atDeviceRate(wrong, rate, captureRate, "deck-early.pcm");
        const negative = compareOutput(captured, wrongOutput, captureRate, 0);
        assert.ok(negative.correlation <= 0.995 || Math.abs(negative.alignmentMs) >= toleranceMs,
          "The integrated test must reject audio that starts 10 ms early.");
        const introStart = rate * 76;
        const intro = await referencePCM(cape.path, introStart, introStart + frames);
        const buildupOutput = await atDeviceRate(intro, rate, captureRate, "deck-buildup.pcm");
        const start = firstSignal(captured);
        const buildup = findPassage(captured, buildupOutput, captureRate,
          start + Math.round(0.5 * captureRate), start + 3 * captureRate);
        const drop = findPassage(captured, expectedOutput, captureRate,
          buildup.offset + Math.round(0.25 * captureRate), buildup.offset + Math.round(1.5 * captureRate));
        console.log(JSON.stringify({ firstFrame, device, captureRate, ...match, earlyControl: negative,
          liveSeek: { buildupCorrelation: buildup.score, dropCorrelation: drop.score } }, null, 2));
      }
    } finally {
      if (app.exitCode === null && app.signalCode === null) app.kill();
      await exit;
    }
  }
}

try {
  if (process.argv.includes("--app")) {
    await runStudio();
  } else {
    await runFrameProof();
  }
} finally {
  await rm(home, { recursive: true, force: true });
}

async function runFrameProof() {
  const [imported, built] = await Promise.allSettled([importTracks(join(home, "library")), buildProbe()]);
  if (imported.status === "rejected") throw imported.reason;
  if (built.status === "rejected") throw built.reason;
  const track = imported.value.find(track => track.title === "Cape Reinga");
  const binary = built.value;
  const decoded = join(home, "canonical.pcm");
  const { sampleRate, channels: sourceChannels, totalFrames } = await decodeCanonicalPCM(track.path, decoded);
  assert.equal(sourceChannels, channels);
  const firstFrame = Math.round(targetMs * sampleRate / 1000);
  const frames = Math.round(sampleRate * 0.32);
  const paddingMs = 100;
  const padding = Math.round(sampleRate * paddingMs / 1000);
  const fade = Math.round(sampleRate * 0.004);
  const wrongFrames = Math.round(sampleRate * 0.01);
  assert.ok(firstFrame + frames <= totalFrames);
  const original = await referencePCM(track.path, firstFrame - wrongFrames, firstFrame + frames);
  assert.equal(original.length, (wrongFrames + frames) * channels);
  const expected = withRamps(original.subarray(wrongFrames * channels), padding, fade);
  const nativeFile = join(home, "native.pcm");
  const capturedFile = join(home, "core-audio.pcm");
  const { stdout } = await run(binary, [
    decoded, String(sampleRate), String(firstFrame), String(frames), String(padding), String(fade),
    nativeFile, capturedFile,
  ], { timeout: 120000 }).catch(error => {
    throw Error(error.stderr || error.message);
  });
  const { captureRate, device, captureFrames } = JSON.parse(stdout);
  const native = floats(await readFile(nativeFile));
  assert.equal(native.length, expected.length, "The native engine must render the entire selected window.");
  const firstExact = (padding + fade) * channels;
  const lastExact = (padding + frames - fade) * channels;
  const renderedWords = words(native.subarray(firstExact, lastExact));
  const expectedWords = words(expected);
  assert.ok(renderedWords.every((value, i) => value === expectedWords[firstExact + i]),
    "The native render samples must match the original at the selected frame.");
  assert.ok(renderedWords.some((value, i) => value !== expectedWords[firstExact + i - channels]),
    "The exact comparison must detect a render one source frame early.");
  assert.ok(native.every((value, i) => Math.abs(value - expected[i]) < 0.000001),
    "The native engine must also render the expected ramps and silence.");

  const captured = floats(await readFile(capturedFile));
  assert.equal(captured.length, captureFrames * channels);
  const reference = await atDeviceRate(expected, sampleRate, captureRate, "expected.pcm");
  const match = compareOutput(captured, reference, captureRate, paddingMs);
  assert.ok(match.correlation > 0.995 && Math.abs(match.alignmentMs) < toleranceMs,
    `The Core Audio output differs from the selected frame. ${JSON.stringify(match)}`);
  const wrong = await atDeviceRate(withRamps(original.subarray(0, frames * channels), padding, fade),
    sampleRate, captureRate, "wrong.pcm");
  const negative = compareOutput(captured, wrong, captureRate, paddingMs);
  assert.ok(negative.correlation <= 0.995 || Math.abs(negative.alignmentMs) >= toleranceMs,
    "The proof must reject a passage that starts 10 ms early.");

  console.log(JSON.stringify({
    track: track.title, selectedMs: targetMs, firstFrame, sampleRate, totalFrames,
    bitExactNativeFrames: frames - 2 * fade,
    output: { device, captureRate, ...match },
    negativeControl: { sourceFrameOffset: -wrongFrames, ...negative },
  }, null, 2));
}
