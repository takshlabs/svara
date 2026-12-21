// Sound vectors for the Learned next-track rules: the LAION CLAP audio encoder
// (laion/clap-htsat-unfused), exported to ONNX by ml/export-clap.py, as Setgraph uses it.
//
// A track's vector is the mean of three 10-second windows centred 25%, 50% and 75%
// through it, each L2-normalised, then normalised again. Tracks up to 10 seconds
// long use one window from the start, repeated to fill it (CLAP's "repeatpad").
// The log-mel front end matches Hugging Face's ClapFeatureExtractor for this
// checkpoint: 48 kHz mono, 1024-point Hann STFT every 480 samples, 64 Slaney mel
// bands from 50 Hz to 14 kHz, 10·log10 power.
//
// Like the YAMNet tagger, this is optional: without the model or the runtime it is
// unavailable and Svara uses Classic or Learned without sound. Nothing here downloads.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import FFT from "fft.js";

const local = createRequire(import.meta.url);
const modelURL = new URL("clap-audio.onnx", import.meta.url);
export const MODEL_SHA =
  "e2edf30f1add5ce4bfb05859227097bd536d42b8b686b1eb092078d24a9cd024";
export const model = "clap-htsat-unfused@3x10s";
export const dim = 512;

export const rate = 48000;
const seconds = 10;
const length = rate * seconds; // 480,000 samples
const nFft = 1024;
const hop = 480;
const bands = 64;
const fmin = 50;
const fmax = 14000;
export const frames = 1 + Math.floor(length / hop); // 1001

export function available() {
  if (!existsSync(modelURL)) return false;
  try {
    local.resolve("onnxruntime-node");
    return true;
  } catch {
    return false;
  }
}

// --- windows --------------------------------------------------------------------------

// Start times of the windows, as Setgraph's window_starts().
export function windowStarts(duration) {
  if (!(duration > seconds)) return [0];
  return [0.25, 0.5, 0.75].map(
    (p) =>
      Math.round(
        Math.min(Math.max(p * duration - seconds / 2, 0), duration - seconds) *
          1000,
      ) / 1000,
  );
}

// Like Setgraph, decode from the start of the file rather than seeking: seeking in a
// variable-bitrate MP3 lands a little off. Windows past the first 15 minutes (long
// mixes) are read by seeking, as Setgraph does. Setgraph reads WAV, AIFF and FLAC
// with libsndfile and averages the channels, and everything else with FFmpeg's own
// mono downmix (not a plain average); both are kept so vectors match its own.
const decodeLimit = 900;
const formats = "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf";

// Mono samples for each [from, to) range (in samples from `start`), reading the
// file from `start` for `span` seconds and stopping once every range is filled.
const averaged = /\.(wav|aiff?|flac)$/i;
function read(path, start, span, ranges) {
  const stereo = averaged.test(path);
  const size = stereo ? 8 : 4;
  return new Promise((resolve, reject) => {
    const args = ["-hide_banner", "-nostdin", "-v", "error", "-threads", "1"];
    args.push("-protocol_whitelist", "file", "-format_whitelist", formats);
    if (start) args.push("-ss", String(start));
    args.push("-t", String(span), "-i", path, "-map", "0:a:0", "-vn");
    args.push("-ac", stereo ? "2" : "1", "-ar", String(rate));
    args.push("-f", "f32le", "pipe:1");
    const ff = spawn("ffmpeg", args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = ranges.map(({ from, to }) => new Float32Array(to - from));
    const filled = ranges.map(() => 0);
    const end = Math.max(...ranges.map((r) => r.to));
    let frame = 0,
      rest = Buffer.alloc(0),
      err = "",
      done = false;
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) return reject(error);
      resolve(out.map((a, i) => a.subarray(0, filled[i])));
    };
    const timer = setTimeout(() => {
      ff.kill();
      finish(Error("Reading the audio took too long."));
    }, 180000);
    ff.stderr.on("data", (d) => (err = (err + d).slice(-500)));
    ff.stdout.on("data", (chunk) => {
      const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const n = Math.floor(buf.length / size);
      for (let i = 0; i < n; i++, frame++) {
        if (frame >= end) break;
        for (let r = 0; r < ranges.length; r++) {
          const { from, to } = ranges[r];
          if (frame >= from && frame < to) {
            const x = stereo
              ? (buf.readFloatLE(i * 8) + buf.readFloatLE(i * 8 + 4)) / 2
              : buf.readFloatLE(i * 4);
            out[r][frame - from] = Number.isFinite(x) ? x : 0;
            filled[r] = frame - from + 1;
          }
        }
      }
      rest = buf.subarray(n * size);
      if (frame >= end) {
        ff.kill();
        finish();
      }
    });
    ff.on("error", finish);
    ff.on("close", (code) =>
      code && !done && frame < end && !filled.some(Boolean)
        ? finish(Error("Could not decode the audio: " + err.trim()))
        : finish(),
    );
  });
}

// The audio of each window, as Setgraph's analyse_track() takes it.
export async function windowAudio(path, starts) {
  const inside = [],
    beyond = [];
  starts.forEach((s, i) => {
    const from = Math.floor(s * rate);
    (from + length <= decodeLimit * rate ? inside : beyond).push({ i, from });
  });
  const audio = new Array(starts.length);
  if (inside.length) {
    const ranges = inside.map(({ from }) => ({ from, to: from + length }));
    const span = Math.max(...ranges.map((r) => r.to)) / rate + 1;
    const got = await read(path, 0, span, ranges);
    inside.forEach(({ i }, k) => (audio[i] = got[k]));
  }
  for (const { i } of beyond)
    audio[i] = (
      await read(path, starts[i], seconds, [{ from: 0, to: length }])
    )[0];
  return audio;
}

// --- log-mel front end ----------------------------------------------------------------

// Slaney mel scale, as librosa's hz_to_mel / mel_to_hz with htk=False.
const fSp = 200 / 3,
  minLogHz = 1000,
  minLogMel = minLogHz / fSp,
  logStep = Math.log(6.4) / 27;
const hzToMel = (f) =>
  f >= minLogHz ? minLogMel + Math.log(f / minLogHz) / logStep : f / fSp;
const melToHz = (m) =>
  m >= minLogMel ? minLogHz * Math.exp(logStep * (m - minLogMel)) : fSp * m;

// librosa.filters.mel(sr, n_fft, n_mels, fmin, fmax, htk=False, norm="slaney"),
// as rows of (first bin, weights).
export const filters = (() => {
  const bins = nFft / 2 + 1;
  const lo = hzToMel(fmin),
    hi = hzToMel(fmax);
  const f = Array.from({ length: bands + 2 }, (_, i) =>
    melToHz(lo + ((hi - lo) * i) / (bands + 1)),
  );
  const rows = [];
  for (let m = 0; m < bands; m++) {
    const norm = 2 / (f[m + 2] - f[m]);
    const w = new Float64Array(bins);
    for (let k = 0; k < bins; k++) {
      const hz = (k * rate) / nFft;
      const lower = (hz - f[m]) / (f[m + 1] - f[m]);
      const upper = (f[m + 2] - hz) / (f[m + 2] - f[m + 1]);
      w[k] = Math.max(0, Math.min(lower, upper)) * norm;
    }
    let first = w.findIndex((x) => x > 0);
    if (first < 0) first = 0;
    let last = bins - 1;
    while (last > first && w[last] === 0) last--;
    rows.push({ first, w: w.slice(first, last + 1) });
  }
  return rows;
})();

const hann = Float64Array.from(
  { length: nFft },
  (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / nFft),
);
const fft = new FFT(nFft);

// Fill to 10 seconds the way ClapFeatureExtractor does: repeat a short clip whole,
// then pad with silence.
export function repeatPad(audio) {
  const out = new Float64Array(length);
  const n = Math.min(audio.length, length);
  if (n === 0) return out;
  const copies = n < length ? Math.floor(length / n) : 1;
  for (let c = 0; c < copies; c++)
    for (let i = 0; i < n; i++) out[c * n + i] = audio[i];
  return out;
}

// frames x bands log-mel values (row-major), as ClapFeatureExtractor's input_features.
export function logMel(audio) {
  const x = repeatPad(audio);
  const half = nFft / 2;
  // Reflect-pad by half a window at each end (librosa's center=True).
  const at = (i) => {
    if (i < 0) return x[-i];
    if (i >= length) return x[2 * (length - 1) - i];
    return x[i];
  };
  const out = new Float32Array(frames * bands);
  const input = new Array(nFft);
  const spectrum = fft.createComplexArray();
  const power = new Float64Array(half + 1);
  for (let t = 0; t < frames; t++) {
    const start = t * hop - half;
    for (let n = 0; n < nFft; n++) input[n] = at(start + n) * hann[n];
    fft.realTransform(spectrum, input);
    for (let k = 0; k <= half; k++)
      power[k] = spectrum[2 * k] ** 2 + spectrum[2 * k + 1] ** 2;
    for (let m = 0; m < bands; m++) {
      const { first, w } = filters[m];
      let s = 0;
      for (let k = 0; k < w.length; k++) s += w[k] * power[first + k];
      out[t * bands + m] = 10 * Math.log10(Math.max(s, 1e-10));
    }
  }
  return out;
}

// --- model ----------------------------------------------------------------------------

let ready;
async function load() {
  process.env.ORT_DISABLE_TELEMETRY = "1";
  const ort = local("onnxruntime-node");
  const weights = readFileSync(modelURL);
  if (createHash("sha256").update(weights).digest("hex") !== MODEL_SHA)
    throw Error("Unexpected CLAP weights. Check ml/README.md.");
  const session = await ort.InferenceSession.create(weights, {
    executionProviders: ["cpu"],
    intraOpNumThreads: Number(process.env.SVARA_SOUND_THREADS) || 4,
    interOpNumThreads: 1,
    graphOptimizationLevel: "all",
  });
  return { ort, session };
}

const unit = (v) => {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return Float32Array.from(v, (x) => x / n);
};

// Embeddings for log-mel windows: one L2-normalised 512-d vector each.
export async function embedMels(mels) {
  ready ??= load().catch((e) => {
    ready = undefined;
    throw e;
  });
  const { ort, session } = await ready;
  const input = new Float32Array(mels.length * frames * bands);
  mels.forEach((m, i) => input.set(m, i * frames * bands));
  const out = await session.run({
    mel: new ort.Tensor("float32", input, [mels.length, 1, frames, bands]),
  });
  const data = out.embedding.data;
  return mels.map((_, i) => unit(data.subarray(i * dim, (i + 1) * dim)));
}

// The track's sound vector and its window vectors, or null without model/runtime.
export async function soundVector(path, duration) {
  if (!available()) return null;
  if (!isAbsolute(path)) throw Error("Select a local audio file.");
  const starts = windowStarts(duration);
  const audio = await windowAudio(path, starts);
  if (!audio.some((a) => a.length)) throw Error("The file has no audio.");
  const windows = await embedMels(audio.map(logMel));
  const mean = new Float64Array(dim);
  for (const w of windows) for (let i = 0; i < dim; i++) mean[i] += w[i];
  return { model, vector: unit(mean), windows, starts };
}
