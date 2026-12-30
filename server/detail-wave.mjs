// Detail waveform for the moving player lane: 150 columns per second, like the Rekordbox detail waveform.
// Each column holds four bytes: the full-band peak, then the low (< 250 Hz), mid (250 Hz–2 kHz) and high (> 2 kHz)
// peaks. All four use one scale, so the 3-band view keeps the real balance between the bands, and the band edges
// match the overview colors (server/spectrum.mjs).

import { createReadStream } from "node:fs";
import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { formats, track } from "./processes.mjs";

export const DETAIL_RATE = 150;
export const DETAIL_SAMPLE_RATE = 22050;
const LOW_HZ = 250;
const HIGH_HZ = 2000;
// Display gains so mids and highs stay visible next to the kick, as in Rekordbox's 3-band view.
export const DETAIL_GAIN = Object.freeze([1, 1.35, 2.1]);
// Bytes hold level ** DETAIL_CURVE, which lifts quiet detail. The player undoes it to compare band energy.
export const DETAIL_CURVE = 0.8;
const CACHE_LIMIT = 400;

// RBJ cookbook biquad coefficients, normalized.
function biquad(kind, freq, rate) {
  const w = (2 * Math.PI * freq) / rate,
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (kind === "low" ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b1 = (kind === "low" ? 1 - cos : -(1 + cos)) / a0;
  return { b0, b1, b2: b0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

// Streaming meter over interleaved PCM at the supplied sample rate.
export function detailMeter(rate, { channels = 1, framesPerColumn = rate / DETAIL_RATE } = {}) {
  const lp = biquad("low", LOW_HZ, rate),
    hp1 = biquad("high", LOW_HZ, rate),
    lp2 = biquad("low", HIGH_HZ, rate),
    hp = biquad("high", HIGH_HZ, rate);
  // Filter state: x1, x2, y1, y2 for each of the four filters.
  const s = new Float64Array(16 * channels);
  let columns = new Float32Array(4 * 4096);
  let count = 0,
    sample = 0,
    boundary = framesPerColumn;
  let peak = 0,
    low = 0,
    mid = 0,
    high = 0;
  const step = (f, o, x) => {
    const y = f.b0 * x + f.b1 * s[o] + f.b2 * s[o + 1] - f.a1 * s[o + 2] - f.a2 * s[o + 3];
    s[o + 1] = s[o];
    s[o] = x;
    s[o + 3] = s[o + 2];
    s[o + 2] = y;
    return y;
  };
  const flush = () => {
    if (4 * (count + 1) > columns.length) {
      const next = new Float32Array(columns.length * 2);
      next.set(columns);
      columns = next;
    }
    columns.set([peak, low, mid, high], 4 * count++);
    peak = low = mid = high = 0;
  };
  return {
    push(samples) {
      for (let i = 0; i < samples.length;) {
        // Meter each channel before combining peaks so opposite phases stay visible.
        for (let c = 0; c < channels; c++) {
          const v = samples[i++];
          const x = Number.isFinite(v) ? v : 0;
          const o = c * 16;
          peak = Math.max(peak, Math.abs(x));
          low = Math.max(low, Math.abs(step(lp, o, x)));
          mid = Math.max(mid, Math.abs(step(lp2, o + 8, step(hp1, o + 4, x))));
          high = Math.max(high, Math.abs(step(hp, o + 12, x)));
        }
        if (++sample >= boundary) {
          flush();
          boundary += framesPerColumn;
        }
      }
    },
    finish() {
      if (sample > boundary - framesPerColumn) flush();
      return pack(columns.subarray(0, 4 * count), count);
    },
  };
}

// Scale to bytes. The reference is a high percentile of the column peaks, so one click does not flatten the track.
export function pack(values, count) {
  const bytes = new Uint8Array(4 * count);
  if (!count) return bytes;
  const peaks = [];
  for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 4000))) peaks.push(values[4 * i]);
  peaks.sort((a, b) => a - b);
  const ref = Math.max(1e-5, peaks[Math.floor((peaks.length - 1) * 0.997)]);
  const scale = (v, gain) => Math.round(255 * Math.min(1, (v * gain) / ref) ** DETAIL_CURVE);
  for (let i = 0; i < count; i++) {
    bytes[4 * i] = scale(values[4 * i], 1);
    for (let b = 0; b < 3; b++) bytes[4 * i + 1 + b] = scale(values[4 * i + 1 + b], DETAIL_GAIN[b]);
  }
  return bytes;
}

// Canonical PCM WAV (the generated sample tracks). Returns mono floats and the sample rate, or null.
export function readWav(buffer) {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE")
    return null;
  let offset = 12,
    format = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt ")
      format = {
        code: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        rate: buffer.readUInt32LE(body + 4),
        bits: buffer.readUInt16LE(body + 14),
      };
    else if (id === "data" && format?.code === 1 && format.bits === 16) {
      const frames = Math.floor(Math.min(size, buffer.length - body) / (2 * format.channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < format.channels; c++) sum += buffer.readInt16LE(body + 2 * (i * format.channels + c));
        out[i] = sum / (format.channels * 32768);
      }
      return { samples: out, rate: format.rate };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

// Decode with FFmpeg to mono floats at DETAIL_SAMPLE_RATE and measure as the samples arrive.
export function measureFile(path, signal) {
  return new Promise((resolve, reject) => {
    const meter = detailMeter(DETAIL_SAMPLE_RATE);
    const child = track(spawn(
      "ffmpeg",
      ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", formats, "-i", path,
        "-map", "0:a:0", "-ac", "1", "-ar", String(DETAIL_SAMPLE_RATE), "-f", "f32le", "pipe:1"],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, signal },
    ));
    let rest = Buffer.alloc(0);
    child.stdout.on("data", (chunk) => {
      const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const size = bytes.length - (bytes.length % 4);
      if (size) {
        // Copy to an aligned buffer: a pipe chunk can start at any byte offset.
        const aligned = new Float32Array(size / 4);
        new Uint8Array(aligned.buffer).set(bytes.subarray(0, size));
        meter.push(aligned);
      }
      rest = bytes.subarray(size);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (signal?.aborted) return reject(signal.reason ?? Error("Aborted"));
      if (code !== 0) return reject(Error("Could not measure the detail waveform."));
      resolve(meter.finish());
    });
  });
}

export function measureSamples(samples, rate) {
  const meter = detailMeter(rate);
  meter.push(samples);
  return meter.finish();
}

// The Mac deck measures the exact interleaved Float32 file sent to the audio engine.
export async function measureCanonicalWave(path, { sampleRate, channels, totalFrames }, signal) {
  const framesPerColumn = Math.max(1, Math.round(sampleRate / DETAIL_RATE));
  const frameBytes = channels * Float32Array.BYTES_PER_ELEMENT;
  const meter = detailMeter(sampleRate, { channels, framesPerColumn });
  let rest = Buffer.alloc(0);
  let framesRead = 0;
  for await (const chunk of createReadStream(path, { signal })) {
    const bytes = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const size = bytes.length - bytes.length % frameBytes;
    // File stream buffers are normally aligned. Keep a complete-frame carry for short reads.
    const samples = bytes.byteOffset % 4 === 0
      ? new Float32Array(bytes.buffer, bytes.byteOffset, size / 4)
      : new Float32Array(Uint8Array.from(bytes.subarray(0, size)).buffer);
    meter.push(samples);
    framesRead += size / frameBytes;
    rest = bytes.subarray(size);
  }
  if (rest.length || framesRead !== totalFrames) throw Error("The PCM waveform has incomplete audio.");
  const peaks = meter.finish();
  return { sampleRate, totalFrames, framesPerColumn, data: Buffer.from(peaks).toString("base64") };
}

// Disk cache: one file per track, named by the audio file's size and change time so an edited file is measured
// again. The oldest files go when the cache holds more than CACHE_LIMIT tracks.
export function detailCache(dir) {
  const folder = join(dir, "detail-waves");
  const name = (id, size, mtime) => `${encodeURIComponent(id)}.${size}.${Math.round(mtime)}.bin`;
  return {
    async read(id, size, mtime) {
      try {
        return new Uint8Array(await readFile(join(folder, name(id, size, mtime))));
      } catch {
        return null;
      }
    },
    async write(id, size, mtime, bytes) {
      await mkdir(folder, { recursive: true });
      const prefix = encodeURIComponent(id) + ".";
      const files = await readdir(folder);
      await Promise.all(files.filter((f) => f.startsWith(prefix)).map((f) => unlink(join(folder, f)).catch(() => {})));
      await writeFile(join(folder, name(id, size, mtime)), bytes);
      if (files.length > CACHE_LIMIT) {
        const aged = await Promise.all(
          files.map(async (f) => ({ f, t: (await stat(join(folder, f)).catch(() => null))?.mtimeMs ?? 0 })),
        );
        aged.sort((a, b) => a.t - b.t);
        await Promise.all(aged.slice(0, files.length - CACHE_LIMIT).map(({ f }) => unlink(join(folder, f)).catch(() => {})));
      }
    },
    async clear(id) {
      const prefix = encodeURIComponent(id) + ".";
      const files = await readdir(folder).catch(() => []);
      await Promise.all(files.filter((f) => f.startsWith(prefix)).map((f) => unlink(join(folder, f)).catch(() => {})));
    },
  };
}
