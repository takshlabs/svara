import { spawn } from "node:child_process";
import { basename, extname } from "node:path";
import { analyzer, pcm } from "./dsp.mjs";
import { audioProfileVersion, spectrumMeter } from "./spectrum.mjs";
import { camelot, cuesFor } from "../src/music.mjs";
import { parentPort, workerData } from "node:worker_threads";
import { formats, run, track } from "./processes.mjs";
// Stop a decode when FFmpeg delivers no audio for this long.
const STALL_MS = Number(process.env.TAAL_DECODE_STALL_MS) || 60000;
function loudness(log, duration) {
  const start = log.lastIndexOf("Summary:");
  const summary = start < 0 ? "" : log.slice(start);
  const read = (pattern) => {
    const value = Number(pattern.exec(summary)?.[1]);
    return Number.isFinite(value) ? value : null;
  };
  const integrated = read(/\bI:\s*(-?\d+\.\d+)\s+LUFS/);
  const integratedThreshold = read(
    /\bI:\s*\S+\s+LUFS\s+Threshold:\s*(-?\d+\.\d+)\s+LUFS/,
  );
  const rangeThreshold = read(
    /LRA:\s*\S+\s+LU\s+Threshold:\s*(-?\d+\.\d+)\s+LUFS/,
  );
  return {
    // FFmpeg uses -70 for an empty integrated gate and 0 for an empty LRA gate.
    integratedLufs:
      duration < 0.4 || (integrated === -70 && integratedThreshold === 0)
        ? null
        : integrated,
    loudnessRangeLu:
      duration < 3 || rangeThreshold === 0
        ? null
        : read(/\bLRA:\s*(\d+\.\d+)\s+LU/),
    truePeakDbtp: read(/\bPeak:\s*(-?\d+\.\d+)\s+dB(?:FS|TP)/),
  };
}
async function readPCM(stream, samplesPerFrame, consume) {
  const stride = 4 * samplesPerFrame;
  let rest = Buffer.alloc(0);
  for await (const chunk of stream) {
    const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const size = bytes.length - (bytes.length % stride);
    if (size) consume(pcm(bytes, size));
    rest = bytes.subarray(size);
  }
  if (rest.length) throw Error("Incomplete PCM frame");
}
export async function analyze({ path, filename, meta = {}, cover, waveformOnly }, signal) {
  const input = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    formats,
    "-i",
    path,
  ];
  const info = JSON.parse(
    (await run(
      "ffprobe",
      [
        "-v",
        "error",
        ...input,
        "-show_entries",
        "format=bit_rate:format_tags=title,artist,album,genre,bpm,tbpm,tempo,tmpo,initialkey,initial key,key,key_scale,tkey,date:stream=codec_type,codec_name,sample_rate,channels,bit_rate:stream_tags=title,artist,album,genre,bpm,tbpm,tempo,tmpo,initialkey,initial key,key,key_scale,tkey,date",
        "-of",
        "json",
      ],
      { timeout: 30000, signal },
    )).stdout,
  );
  const tags = Object.fromEntries(
    Object.entries({
      ...info.streams.find((s) => s.codec_type === "audio")?.tags,
      ...info.format?.tags,
    }).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const audio = info.streams.find((s) => s.codec_type === "audio");
  if (!audio) throw Error("No audio stream");
  const bitsPerSecond = [Number(audio.bit_rate), Number(info.format?.bit_rate)]
    .find((rate) => Number.isFinite(rate) && rate > 0);
  let art = false;
  if (cover && info.streams.some((s) => s.codec_type === "video"))
    try {
      await run(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          ...input,
          "-an",
          "-frames:v",
          "1",
          "-vf",
          "scale=480:480:force_original_aspect_ratio=decrease",
          "-y",
          cover,
        ],
        { timeout: 15000, signal },
      );
      art = true;
    } catch {}
  signal?.throwIfAborted();

  const spectralRate = Math.min(Number(audio.sample_rate), 48000);
  const channels = audio.channels;
  if (!Number.isInteger(channels) || channels < 1 || !(spectralRate > 0))
    throw Error("Unknown audio channel count or sample rate");
  const spectral = spectrumMeter(spectralRate, channels);
  if (waveformOnly) {
    const child = track(spawn("ffmpeg", [
      "-nostdin", "-v", "error", ...input, "-map", "0:a:0",
      "-ac", String(channels), "-ar", String(spectralRate),
      "-f", "f32le", "pipe:1",
    ], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, signal }));
    const done = new Promise(resolve => {
      child.once("error", () => resolve(-1));
      child.once("close", resolve);
    });
    const watchdog = setInterval(() => {
      if (Date.now() - lastAudio >= STALL_MS) child.kill();
    }, 1000);
    let lastAudio = Date.now();
    try {
      const [code] = await Promise.all([done, readPCM(child.stdout, channels, samples => {
        spectral.push(samples);
        lastAudio = Date.now();
      })]);
      signal?.throwIfAborted();
      if (code !== 0) throw Error("Could not measure waveform.");
      return { waveColors: spectral.waveforms() };
    } finally {
      clearInterval(watchdog);
      if (child.exitCode === null) child.kill();
    }
  }
  const dsp = analyzer();

  const child = track(spawn(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-v",
      "info",
      ...input,
      "-filter_complex",
      "[0:a:0]asplit=3[dsp][bands][meter];[meter]ebur128=peak=true:framelog=verbose[measured]",
      "-map",
      "[dsp]",
      "-ac",
      "1",
      "-ar",
      "12000",
      "-f",
      "f32le",
      "pipe:1",
      "-map",
      "[bands]",
      // readPCM frames by the probed channel count. Pin it so a stream that changes layout stays aligned.
      "-ac",
      String(channels),
      "-ar",
      String(spectralRate),
      "-f",
      "f32le",
      "pipe:3",
      "-map",
      "[measured]",
      "-f",
      "null",
      "-",
    ],
    { stdio: ["ignore", "pipe", "pipe", "pipe"], windowsHide: true, signal },
  ));
  let log = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    log = (log + chunk).slice(-8192);
  });
  const done = new Promise((resolve) => {
    child.on("error", () => resolve(-1));
    child.on("close", resolve);
  });
  // A removed drive or stalled share can leave FFmpeg waiting forever and block every later import.
  let lastAudio = Date.now(),
    stalled = false;
  const watchdog = setInterval(() => {
    if (Date.now() - lastAudio < STALL_MS) return;
    stalled = true;
    child.kill();
  }, 1000);
  let code;
  try {
    [code] = await Promise.all([
      done,
      // Stamp after processing so slow analysis of a large chunk is not mistaken for a stall.
      readPCM(child.stdout, 1, (samples) => {
        dsp.push(samples);
        lastAudio = Date.now();
      }),
      readPCM(child.stdio[3], channels, (samples) => {
        spectral.push(samples);
        lastAudio = Date.now();
      }),
    ]);
  } catch (error) {
    child.kill();
    if (!stalled) throw error;
  } finally {
    clearInterval(watchdog);
  }
  signal?.throwIfAborted();
  if (stalled)
    throw Error("Audio stopped arriving. Check that the drive is connected.");
  if (code !== 0) throw Error("Decode failed");
  const analysis = dsp.finish();
  const chunks = basename(filename || path, extname(filename || path)).split(
    " - ",
  );
  const tempo = parseFloat(meta.bpm || tags.bpm || tags.tbpm || tags.tempo || tags.tmpo);
  const bpm = tempo >= 30 && tempo <= 320 ? tempo : analysis.bpm;
  const rawKey =
    tags.initialkey || tags["initial key"] || tags.key || tags.tkey || "";
  const keyTag = camelot(
    rawKey +
      (/^minor$/i.test(tags.key_scale) && /^[A-G][#b]?$/i.test(rawKey)
        ? "m"
        : ""),
  );
  const key = camelot(meta.key) || keyTag || analysis.key;
  const supplied = meta.rekordbox?.marks ?? meta.cues;
  const cues =
    supplied?.filter((c) => c.time >= 0 && c.time < analysis.duration + 0.1) ||
    [];
  const suggested = analysis.tempoVariable
    ? []
    : bpm === analysis.bpm
      ? analysis.cues
      : cuesFor(analysis.duration, bpm, analysis.phase, analysis.drop || undefined);
  return {
    ...analysis,
    audioProfile: {
      version: audioProfileVersion,
      ...loudness(log, analysis.duration),
      spectrum: spectral.finish(),
    },
    waveColors: spectral.waveforms(),
    version: 2,
    rekordbox: meta.rekordbox,
    bpmSource:
      tempo >= 30 && tempo <= 320
        ? meta.bpm
          ? "Rekordbox"
          : "File tag"
        : "Analysis",
    keySource: camelot(meta.key)
      ? "Rekordbox"
      : keyTag
        ? "File tag"
        : "Analysis",
    suggested,
    notes: meta.notes || "",
    art,
    codec: audio.codec_name,
    ...(bitsPerSecond && { bitrate: Math.max(1, Math.round(bitsPerSecond / 1000)) }),
    sampleRate: audio.sample_rate,
    detectedKey: analysis.key,
    detectedBpm: analysis.bpm,
    bpm,
    key,
    title: meta.title || tags.title || chunks.at(-1),
    artist:
      meta.artist ||
      tags.artist ||
      (chunks.length > 1 ? chunks[0] : "Unknown artist"),
    genre: meta.genre || tags.genre || analysis.style,
    estimatedGenre: !meta.genre && !tags.genre,
    album: meta.album || tags.album || "",
    year: meta.year && meta.year !== "0" ? meta.year : tags.date?.slice(0, 4),
    cues:
      cues.length || meta.rekordbox
        ? cues
        : suggested.map((c) => ({ ...c, suggested: true })),
    tags: [],
    rating: meta.rating ?? 0,
    fav: false,
  };
}
if (parentPort) {
  const controller = new AbortController();
  parentPort.once("message", () => controller.abort());
  analyze(workerData, controller.signal)
    .then((track) => parentPort.postMessage({ track }))
    .catch((error) => parentPort.postMessage({ error: error.message }))
    .finally(() => parentPort.close());
}
