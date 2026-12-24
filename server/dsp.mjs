import { major, minor, pitch, clamp } from "../src/music.mjs";
const rate = 12000,
  N = 8192,
  hop = 120;
const hann = Float64Array.from(
  { length: N },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)),
);
// Radix-2 FFT. Accumulate interpolated spectral peaks in a pitch class histogram.
function chroma(samples, pc) {
  const re = Float64Array.from(samples, (x, i) => x * hann[i]),
    im = new Float64Array(N);
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    while (j & b) {
      j ^= b;
      b >>= 1;
    }
    j ^= b;
    if (i < j) {
      const tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
    }
  }
  for (let m = 2; m <= N; m *= 2) {
    const c = Math.cos((-2 * Math.PI) / m),
      s = Math.sin((-2 * Math.PI) / m);
    for (let k = 0; k < N; k += m) {
      let x = 1,
        y = 0;
      for (let i = k; i < k + m / 2; i++) {
        const j = i + m / 2,
          t = x * re[j] - y * im[j],
          u = x * im[j] + y * re[j];
        re[j] = re[i] - t;
        im[j] = im[i] - u;
        re[i] += t;
        im[i] += u;
        const z = x * c - y * s;
        y = x * s + y * c;
        x = z;
      }
    }
  }
  let max = 0;
  for (let i = 19; i <= 1501; i++) {
    re[i] = Math.hypot(re[i], im[i]);
    max = Math.max(max, re[i]);
  }
  for (let i = 22; i < 1498; i++) {
    const a = re[i - 1],
      b = re[i],
      c = re[i + 1];
    if (b < max * 0.04 || b <= a || b < c) continue;
    // Narrow peaks carry more tonal evidence than short broadband transients.
    const contrast = 1 - (re[i - 3] + re[i + 3]) / (2 * b);
    if (contrast < 0.52) continue;
    const freq = ((i + (0.5 * (a - c)) / (a - 2 * b + c)) * rate) / N;
    const midi = 69 + 12 * Math.log2(freq / 440);
    const position = (midi % 12) * 10,
      bin = Math.floor(position);
    const weight = Math.pow(b, 0.72) * contrast * contrast;
    pc[bin] += weight * (1 - position + bin);
    pc[(bin + 1) % 120] += weight * (position - bin);
  }
}
function keyEstimate(peaks) {
  // Estimate tuning in cents from all narrow peaks, then fold the corrected
  // histogram onto the nearest 12 equal-tempered pitch classes.
  let real = 0,
    imag = 0,
    total = 0;
  for (let i = 0; i < peaks.length; i++) {
    real += peaks[i] * Math.cos((2 * Math.PI * i) / 10);
    imag += peaks[i] * Math.sin((2 * Math.PI * i) / 10);
    total += peaks[i];
  }
  const tuningStrength = Math.hypot(real, imag) / (total || 1);
  const offset =
    tuningStrength > 0.25 ? Math.atan2(imag, real) / (2 * Math.PI) : 0;
  const pc = new Float64Array(12);
  for (let i = 0; i < peaks.length; i++) {
    const position = i / 10 - offset;
    const bin = Math.round(position);
    pc[(bin + 12) % 12] += peaks[i] * Math.cos(Math.PI * (position - bin)) ** 2;
  }
  const profiles = [
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  ];
  const norm = (v) => {
    const mean = v.reduce((s, x) => s + x) / 12;
    const mag = Math.hypot(...v.map((x) => x - mean)) || 1;
    return v.map((x) => (x - mean) / mag);
  };
  const p = norm(pc);
  const choices = profiles
    .flatMap((profile, m) => {
      const weights = norm(profile);
      return (m ? minor : major).map((n, i) => ({
        key: i + 1 + (m ? "A" : "B"),
        // Mild minor-mode prior for electronic music. Explicit track keys always win.
        r:
          (m ? 0.08 : 0) +
          weights.reduce((s, w, j) => s + p[(pitch(n) + j) % 12] * w, 0),
      }));
    })
    .sort((a, b) => b.r - a.r);
  const gap = choices[0].r - choices[1].r;
  const key =
    choices[0].r < 0.38 ||
    tuningStrength < 0.05 ||
    gap < 0.012 ||
    pc.filter((x) => x > Math.max(...pc) * 0.08).length < 2
      ? ""
      : choices[0].key;
  return {
    key,
    keyMargin: +gap.toFixed(3),
    tuningCents: tuningStrength > 0.25 ? Math.round(offset * 100) : null,
    tuningStrength: rounded(tuningStrength),
    keyConfidence: key
      ? rounded(
          clamp(
            Math.min(1, choices[0].r) *
              Math.min(1, Math.sqrt(gap / 0.14)) *
              Math.min(1, Math.sqrt(tuningStrength / 0.4)),
            0,
            1,
          ),
        )
      : 0,
  };
}
const rounded = (x) => Math.round(x * 1000) / 1000;
const fps = rate / hop;
const lagCount = 700;
const beatsPerMinute = 60 * fps;

// Normalize local dynamics. Mean centering removes the positive floor in the
// onset autocorrelation. Quiet tracks and loud masters use the same threshold.
function localRhythm(onsets, first, last) {
  const n = last - first;
  const values = new Float64Array(n);
  const ac = new Float64Array(lagCount);
  let sum = 0,
    power = 0;
  for (let i = 0; i < n; i++) sum += values[i] = Math.sqrt(onsets[i + first]);
  const mean = sum / n;
  if (mean < 1e-7) return ac;
  for (let i = 0; i < n; i++) {
    const v = values[i] - mean;
    values[i] = v;
    power += v * v;
  }
  if (power < 1e-10) return ac;
  for (let k = 10; k < lagCount && k < n; k++) {
    let dot = 0;
    for (let i = k; i < n; i++) dot += values[i] * values[i - k];
    ac[k] = dot / power;
  }
  return ac;
}
function at(ac, lag) {
  const i = Math.floor(lag);
  return ac[i] + (ac[i + 1] - ac[i]) * (lag - i);
}
function candidate(ac) {
  // Compare pulse, backbeat, bar and two-bar repetition. The latter terms
  // distinguish syncopation from a strong but misleading dotted beat.
  let strength = 0,
    bpm = 0;
  for (let tick = 720; tick <= 2000; tick++) {
    const t = (beatsPerMinute * 10) / tick;
    const score =
      0.3 * at(ac, t) +
      0.26 * at(ac, 2 * t) +
      0.26 * at(ac, 4 * t) +
      0.18 * at(ac, 8 * t);
    if (score > strength) {
      strength = score;
      bpm = tick / 10;
    }
  }
  return { bpm, strength };
}
function phaseEstimate(onsets, bpm) {
  const period = beatsPerMinute / bpm;
  const bins = new Float64Array(Math.round(period));
  // Average attacks across the track, compensating for the smoothing delay.
  for (let i = 0; i < onsets.length; i++) {
    const bin =
      Math.round((((i - 2 + period) % period) * bins.length) / period) %
      bins.length;
    bins[bin] += Math.sqrt(onsets[i]);
  }
  const smooth = bins.map(
    (v, j) =>
      2 * v +
      bins[(j + bins.length - 1) % bins.length] +
      bins[(j + 1) % bins.length],
  );
  const index = smooth.indexOf(Math.max(...smooth));
  const left = smooth[(index + bins.length - 1) % bins.length],
    mid = smooth[index],
    right = smooth[(index + 1) % bins.length];
  const delta =
    mid > left || mid > right
      ? (0.5 * (right - left)) / (2 * mid - right - left)
      : 0;
  let phase = ((index + delta) * period) / bins.length;
  if (phase > period - 1.5) phase = 0;
  return rounded(Math.max(0, phase / fps));
}
// Where the beat falls within one period over a window, as a fraction of a beat, and how far the
// strongest bin stands above the average. Uses absolute frame positions so windows compare directly.
function windowPhase(onsets, bpm, start, end) {
  const period = beatsPerMinute / bpm;
  const n = Math.max(8, Math.round(period));
  const bins = new Float64Array(n);
  for (let i = start; i < end; i++)
    bins[Math.floor(((i % period) / period) * n) % n] += Math.sqrt(onsets[i]);
  let best = 0;
  for (let j = 1; j < n; j++) if (bins[j] > bins[best]) best = j;
  const mean = bins.reduce((s, x) => s + x, 0) / n;
  return { at: (best + 0.5) / n, clarity: mean > 0 ? bins[best] / mean : 0 };
}
// How far the beat wanders from a steady grid over the track, in beats. The grid phase is measured in
// short windows and unwrapped from window to window, so a drift of several beats is measured in full.
// A straight-line trend only means the BPM is slightly off, so the spread is taken around the best
// line. Windows without a clear pulse (breakdowns, intros) are skipped. Tracks under a minute return 0.
const maxGridDrift = 0.3;
function gridDrift(onsets, bpm) {
  const size = Math.round(8 * fps);
  if (!bpm || onsets.length < 60 * fps) return 0;
  const points = [];
  let previous, offset = 0;
  for (let start = 0; start + size <= onsets.length; start += size) {
    const { at, clarity } = windowPhase(onsets, bpm, start, start + size);
    if (clarity < 1.8) continue;
    if (previous !== undefined) {
      let step = at - previous;
      step -= Math.round(step);
      offset += step;
    }
    previous = at;
    points.push([start, offset]);
  }
  if (points.length < 4) return 0;
  const n = points.length;
  const mx = points.reduce((s, [x]) => s + x, 0) / n;
  const my = points.reduce((s, [, y]) => s + y, 0) / n;
  const sxx = points.reduce((s, [x]) => s + (x - mx) ** 2, 0);
  const slope = sxx ? points.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / sxx : 0;
  let low = Infinity, high = -Infinity;
  for (const [x, y] of points) {
    const residual = y - my - slope * (x - mx);
    low = Math.min(low, residual);
    high = Math.max(high, residual);
  }
  return high - low;
}
// A 10 ms frame can bias a one-bar estimate by tenths of a BPM.
// Re-estimate the period from successively more distant bar repetitions,
// using the previous estimate to keep each search near its true lag.
function refine(onsets, initial) {
  let period = beatsPerMinute / initial;
  const values = Float64Array.from(onsets, Math.sqrt);
  const mean = values.reduce((s, x) => s + x, 0) / values.length;
  for (let i = 0; i < values.length; i++) values[i] -= mean;
  for (let beats = 16; beats * period < values.length * 0.6; beats *= 2) {
    const lag = Math.round(period * beats);
    const score = new Float64Array(11);
    for (let i = 0; i < score.length; i++) {
      const k = lag + i - 5;
      let xy = 0,
        xx = 0,
        yy = 0;
      for (let j = k; j < values.length; j++) {
        const x = values[j],
          y = values[j - k];
        xy += x * y;
        xx += x * x;
        yy += y * y;
      }
      score[i] = xy / (Math.sqrt(xx * yy) || 1);
    }
    const best = Math.max(...score),
      i = score.indexOf(best);
    if (i === 0 || i === 10 || best < 0.12) break;
    const left = score[i - 1],
      right = score[i + 1];
    period =
      (lag + i - 5 + (0.5 * (right - left)) / (2 * best - left - right)) /
      beats;
  }
  const exact = beatsPerMinute / period;
  // Do not quantize the whole signal to integer BPM.
  return Math.abs(exact - Math.round(exact)) < 0.012
    ? Math.round(exact)
    : Math.round(exact * 100) / 100;
}
function tempo(onsets, levels) {
  const unknown = {
    bpm: 0,
    pulse: 0,
    phase: 0,
    tempoConfidence: 0,
    alternateBpm: 0,
    tempoVariable: false,
  };
  const n = onsets.length;
  if (n < 4 * fps) return unknown;
  const rms = Math.sqrt(levels.reduce((s, x) => s + x * x, 0) / n);
  // Avoid inferring beats from the phase of a continuous tone at frame edges.
  const activity = Math.sqrt(onsets.slice(8).reduce((s, x) => s + x, 0) / n);
  if (activity < rms * 0.017) return unknown;
  const count = Math.max(1, Math.floor(n / (16 * fps)));
  const ac = new Float64Array(lagCount);
  const votes = [];
  for (let j = 0; j < count; j++) {
    const slice = localRhythm(
      onsets,
      Math.floor((n * j) / count),
      Math.floor((n * (j + 1)) / count),
    );
    const vote = candidate(slice);
    if (vote.strength < 0.115) continue;
    votes.push(vote);
    for (let i = 0; i < lagCount; i++) ac[i] += slice[i];
  }
  if (!votes.length) return unknown;
  for (let i = 0; i < lagCount; i++) ac[i] /= votes.length;
  let { bpm, strength } = candidate(ac);
  if (!bpm || strength < 0.09) return unknown;
  // A drum-and-bass backbeat often has greater autocorrelation than the kick.
  // Prefer double time only when the recording has real subdivisions or accents.
  const lag = beatsPerMinute / bpm;
  const doubleEvidence = Math.max(
    at(ac, 0.5 * lag),
    at(ac, 0.25 * lag),
    at(ac, 0.75 * lag),
  );
  if (bpm <= 99 && doubleEvidence > 0.075) bpm *= 2;

  const agrees = (t) =>
    Math.min(...[0.5, 1, 2].map((r) => Math.abs(t * bpm ** -1 * r - 1))) <
    0.018;
  const disagreement = votes.filter((v) => !agrees(v.bpm) && v.strength > 0.18);
  let tempoVariable =
    disagreement.length >= Math.max(1, Math.ceil(votes.length * 0.27));
  const coverage = votes.length / count;
  if (!tempoVariable) bpm = refine(onsets, bpm);
  // Slow drift (live drums, older records) passes the vote test, but a fixed grid then slides
  // off the beat. Treat a grid that no longer lines up at the end as variable tempo.
  if (!tempoVariable && gridDrift(onsets, bpm) > maxGridDrift) tempoVariable = true;
  const alternateBpm =
    bpm >= 144 ? rounded(bpm / 2) : bpm <= 100 ? rounded(bpm * 2) : 0;
  const tempoConfidence = rounded(
    clamp(
      (0.42 + 0.65 * strength) *
        Math.sqrt(coverage) *
        (1 - disagreement.length / votes.length),
      0,
      1,
    ),
  );
  return {
    bpm,
    alternateBpm,
    pulse: rounded(strength),
    phase: phaseEstimate(onsets, bpm),
    tempoVariable,
    tempoConfidence,
  };
}

// Locate the first and last audible sections, then compare the change in
// low-frequency and full-band level across each possible beat boundary.
function phraseCues(levels, lowLevels, duration, rhythm) {
  const { bpm, phase, tempoVariable } = rhythm;
  const unknown = { cues: [], drop: 0 };
  if (!bpm || tempoVariable) return unknown;
  const beat = 60 / bpm;
  const loudness = levels.reduce((a, b) => Math.max(a, b), 0);
  const first = levels.findIndex((v) => v > 0.1 * loudness) / fps;
  const last = levels.findLastIndex((v) => v > 0.1 * loudness) / fps;
  const anchor = phase + Math.max(0, Math.round((first - phase) / beat)) * beat;
  const endBeat = Math.floor((last - anchor) / beat);
  if (endBeat < 4) return unknown;
  const energy = new Float64Array(levels.length + 1);
  for (let i = 0; i < levels.length; i++)
    energy[i + 1] = energy[i] + levels[i] + 1.4 * lowLevels[i];
  const frame = (k) =>
    clamp(Math.round((anchor + k * beat) * fps), 0, levels.length);
  const mean = (a, b) =>
    (energy[frame(b)] - energy[frame(a)]) / Math.max(1, frame(b) - frame(a));
  let best = 0,
    peak = -1;
  for (let k = 8; k <= endBeat - 8; k++) {
    const prior = mean(k - 8, k),
      now = mean(k, k + 8);
    const change = (now - prior) * (0.6 * now + 0.4 * mean(k, k + 2));
    const weight = k % 32 === 0 ? 1.22 : k % 4 === 0 ? 1.08 : 1;
    if (change * weight > best) {
      best = change * weight;
      peak = k;
    }
  }
  const average = mean(0, endBeat);
  if (best < 0.15 * average * average) peak = -1;
  const cues = [];
  function mark(name, k) {
    const time = rounded(anchor + k * beat);
    if (
      k >= 0 &&
      time < duration &&
      cues.every((c) => Math.abs(c.time - time) > beat * 3)
    )
      cues.push({ name, time });
  }
  mark("Intro", 0);
  if (peak >= 0) {
    mark("Peak", peak);
    if (peak >= 40) mark("Build", peak - 32);
  }
  if (endBeat >= 64)
    mark("Mix out", Math.max(32, Math.round((endBeat - 63) / 32) * 32));
  else if (endBeat >= 32)
    mark("Mix out", Math.max(16, Math.round((endBeat - 31) / 16) * 16));
  return {
    drop: peak >= 0 ? rounded(anchor + peak * beat) : 0,
    cues: cues.sort((a, b) => a.time - b.time),
  };
}
export function analyzer() {
  let count = 0,
    sum = 0,
    bass = 0,
    treble = 0,
    lp = 0,
    prev = 0,
    peak = 0,
    old = [0, 0, 0];
  const levels = [],
    lowLevels = [],
    onsets = [],
    pc = new Float64Array(120),
    frame = new Float32Array(N);
  let sq = 0,
    high = 0,
    low = 0;
  const history = Array.from({ length: 6 }, () => [0, 0, 0]);
  return {
    push(samples) {
      for (const x of samples) {
        lp += 0.067 * (x - lp);
        sq += x * x;
        low += lp * lp;
        high += (x - prev) ** 2;
        prev = x;
        peak = Math.max(peak, Math.abs(x));
        const p = count % 18000;
        if (p < N) frame[p] = x;
        if (p === N - 1) chroma(frame, pc);
        if (++count % hop === 0) {
          const now = [
            Math.sqrt(sq / hop),
            Math.sqrt(low / hop),
            Math.sqrt(high / hop),
          ];
          history.shift();
          history.push(now);
          const smooth = now.map(
            (_, i) =>
              history.reduce((s, f, j) => s + f[i] * [1, 2, 3, 3, 2, 1][j], 0) /
              12,
          );
          onsets.push(
            smooth.reduce((a, z, i) => a + Math.max(0, z - old[i]) ** 2, 0),
          );
          levels.push(now[0]);
          lowLevels.push(now[1]);
          old = smooth;
          sum += sq;
          bass += low;
          treble += high;
          sq = low = high = 0;
        }
      }
    },
    finish() {
      const duration = count / rate;
      if (!levels.length) throw Error("No decodable audio");
      const db = 10 * Math.log10(Math.max(1e-10, sum / count));
      const brightness = Math.sqrt(treble / (sum || 1)),
        bottom = bass / (sum || 1);
      const rhythm = tempo(onsets, levels),
        { bpm, pulse } = rhythm,
        harmony = keyEstimate(pc),
        { key } = harmony;
      const scale = (x) => clamp(Math.round(x), 1, 10);
      const energy = scale(
        4 +
          (db + 23) * 0.19 +
          brightness * 4 +
          pulse * 2 +
          (bpm ? (bpm - 120) / 40 : 0),
      );
      const dance = scale(1 + pulse * 7 + bottom * 2 + (bpm ? 1 : 0));
      const mood = key.endsWith("B")
        ? energy >= 7
          ? "Euphoric"
          : "Warm"
        : energy >= 8
          ? "Intense"
          : brightness < 0.22
            ? "Dark"
            : "Atmospheric";
      const style = !bpm
        ? "Unclassified"
        : bpm >= 155
          ? bottom > 0.32
            ? "Drum & Bass"
            : "Fast electronic"
          : bpm >= 132
            ? "Techno"
            : bpm >= 115
              ? brightness < 0.24
                ? "Deep House"
                : "House"
              : bpm >= 96
                ? "Downtempo"
                : "Slow groove";
      const wave = Array.from({ length: 768 }, (_, i) => {
        const start = Math.floor((i * levels.length) / 768),
          end = Math.min(
            levels.length,
            Math.max(start + 1, Math.floor(((i + 1) * levels.length) / 768)),
          );
        let max = 0,
          avg = 0;
        for (let j = start; j < end; j++) {
          max = Math.max(max, levels[j]);
          avg += levels[j];
        }
        return max * 0.48 + (0.52 * avg) / (end - start);
      });
      const mx = Math.max(...wave) || 1;
      return {
        duration,
        ...rhythm,
        ...harmony,
        ...phraseCues(levels, lowLevels, duration, rhythm),
        energy,
        dance,
        mood,
        style,
        bottom: +bottom.toFixed(3),
        brightness: +brightness.toFixed(3),
        wave: wave.map((x) => Math.round((100 * x) / mx)),
        db: +db.toFixed(1),
        peak: +peak.toFixed(3),
      };
    },
  };
}

// FFmpeg output can land at any byte offset, and a damaged float file can hold NaN or
// Infinity, which would poison every running sum. Copy when unaligned and zero bad samples.
export function pcm(bytes, length = bytes.length - (bytes.length % 4)) {
  const floats =
    bytes.byteOffset % 4 === 0
      ? new Float32Array(bytes.buffer, bytes.byteOffset, length / 4)
      : new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + length));
  for (let i = 0; i < floats.length; i++)
    if (!Number.isFinite(floats[i])) floats[i] = 0;
  return floats;
}
