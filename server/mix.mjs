import { spectrumMeter } from "./spectrum.mjs";
import { parentPort, workerData } from "node:worker_threads";
export const rate = 44100;
const samples = (x) => Math.round(x * rate);

// Stereo WSOLA. Copy each beat attack intact, then adjust spacing between
// attacks. Both channels share the splice point to keep the stereo image.
export function stretch(input, frames, speed, beat) {
  if (speed === 1) return input.subarray(0, frames * 2);
  const output = new Float32Array(frames * 2);
  const length = input.length / 2;
  const hop = samples(0.03),
    blend = samples(0.012),
    search = samples(0.009);
  // Search for a coherent splice close to the requested source position.
  function find(from, ideal) {
    let best = -Infinity,
      pos = ideal;
    const stop = Math.min(blend, frames - from);
    function cost(i, stride) {
      let xy = 0,
        xx = 0,
        yy = 0;
      for (let j = 0; j < stop; j += stride) {
        const l = output[2 * (from + j)],
          r = output[2 * (from + j) + 1];
        const u = input[2 * (i + j)],
          v = input[2 * (i + j) + 1];
        xy += l * u + r * v;
        xx += l * l + r * r;
        yy += u * u + v * v;
      }
      const score =
        (2 * xy) / (xx + yy + 1e-10) - 0.13 * ((i - ideal) / search) ** 2;
      if (score > best) {
        best = score;
        pos = i;
      }
    }
    const lo = Math.max(0, ideal - search),
      hi = Math.min(length - blend, ideal + search);
    for (let i = lo; i <= hi; i += 5) cost(i, 8);
    const coarse = pos;
    best = -Infinity;
    for (let i = Math.max(lo, coarse - 5); i <= Math.min(hi, coarse + 5); i++)
      cost(i, 2);
    return pos;
  }
  // Never accumulate rounded hop errors across beats.
  for (let k = 0; samples(k * beat) < frames; k++) {
    const down = samples(k * beat);
    const anchor = Math.max(0, down - 2 * blend);
    const boundary = samples((k + 1) * beat);
    const next = boundary >= frames ? frames : boundary - 2 * blend;
    for (let p = anchor; p < next;) {
      const q = Math.min(next, p + (p === anchor ? 3 * hop : hop));
      const src =
        p === anchor
          ? samples(k * beat * speed) + p - down
          : find(p, Math.round(p * speed));
      const last = Math.min(q + blend, frames, p + length - src);
      for (let i = p; i < last; i++) {
        const weight =
          p === 0 || i - p >= blend
            ? 1
            : 0.5 - 0.5 * Math.cos((Math.PI * (i - p)) / blend);
        for (let ch = 0; ch < 2; ch++) {
          const ix = i * 2 + ch;
          output[ix] += weight * (input[(i - p + src) * 2 + ch] - output[ix]);
        }
      }
      p = q;
    }
  }
  return output;
}
// A forward and reverse one-pole filter gives a low band with no phase delay.
// Remove only the overlap in bass. Keep both tracks intact outside the fade.
function lowBand(samples) {
  const filtered = new Float32Array(samples.length);
  const k = 1 - Math.exp((-2 * Math.PI * 135) / rate);
  for (let ch = 0; ch < 2; ch++) {
    let y = 0;
    for (let i = ch; i < samples.length; i += 2)
      filtered[i] = y += k * (samples[i] - y);
    for (let i = samples.length - 2 + ch; i >= 0; i -= 2)
      filtered[i] = y += k * (filtered[i] - y);
  }
  return filtered;
}
function powerBetween(buffer, start, stop) {
  let sum = 0;
  for (let i = start; i < stop; i += 16) {
    sum += buffer[2 * i] ** 2 + buffer[2 * i + 1] ** 2;
  }
  return sum / Math.ceil((stop - start) / 16);
}
export function mix(a, b, plan, late, includeColors = false) {
  const { lead, duration, total, speed, gb, skip } = plan;
  const count = samples(total),
    start = samples(lead),
    fade = samples(duration),
    cut = skip ? samples(skip.at) : count - start;
  if (
    a.length / 2 < start + fade - rate * 0.1 ||
    b.length / 2 < cut * speed - rate * 0.1 ||
    (skip &&
      (!late || late.length / 2 < (count - start - cut) * speed - rate * 0.1))
  )
    throw Error(
      "Audio ends before the requested cue. Check the file duration.",
    );
  const beat = 60 / (gb?.bpm || 120) / speed;
  const incoming = stretch(b, cut, speed, beat);
  const nearDrop = skip
    ? stretch(late, count - start - cut, speed, beat)
    : null;
  const output = new Float32Array(count * 2);
  const levels = new Uint8Array(640);
  const power = new Float64Array(640);
  const lowsA = plan.bass ? lowBand(a) : null;
  const lowsB = plan.bass
    ? lowBand(incoming.subarray(0, 2 * (fade + 1024)))
    : null;
  let bassSwap = 0.5;
  if (lowsA && lowsB) {
    const middleStart = Math.floor(fade * 0.35);
    const middleEnd = Math.floor(fade * 0.6);
    const bassA = powerBetween(lowsA, start + middleStart, start + middleEnd);
    const bassB = powerBetween(lowsB, middleStart, middleEnd);
    // Delay the bass swap when the incoming track is still in a breakdown.
    if (bassB < bassA * 0.25) bassSwap = 0.77;
    else if (bassA < bassB * 0.25) bassSwap = 0.37;
  }
  const meters = includeColors ? [spectrumMeter(rate, 2), spectrumMeter(rate, 2)] : null;
  const chunk = meters && [new Float32Array(8192), new Float32Array(8192)];
  let delivered = 0;
  const spliceRamp = samples(0.012);
  let peak = 1;
  for (let i = 0; i < count; i++) {
    const x = Math.min(1, Math.max(0, (i - start) / fade));
    const left = Math.cos((x * Math.PI) / 2),
      right = Math.sin((x * Math.PI) / 2);
    const handoff = Math.max(0, Math.min(1, (x - bassSwap + 0.1) * 5));
    const ramp = Math.min(
      1,
      i / (rate * 0.012),
      (count - 1 - i) / (rate * 0.18),
    );
    const bucket = Math.floor((i * 320) / count);
    for (let ch = 0; ch < 2; ch++) {
      const j = i * 2 + ch;
      const other = j - start * 2;
      const u = (a[j] || 0) * left + (lowsA?.[j] || 0) * (1 - handoff - left);
      const bFrame = i - start;
      const spliceGain = skip
        ? Math.min(1, Math.abs(bFrame - cut) / spliceRamp)
        : 1;
      const bSample =
        bFrame < cut ? incoming[other] : nearDrop?.[other - cut * 2];
      const v =
        (bSample || 0) * right * spliceGain +
        (lowsB?.[other] || 0) * (handoff - right);
      const y = (u + v) * ramp;
      power[bucket] += u * u;
      power[320 + bucket] += v * v;
      output[j] = y;
      if (chunk) {
        chunk[0][delivered] = u * ramp;
        chunk[1][delivered++] = v * ramp;
      }
      peak = Math.max(peak, Math.abs(y));
    }
    if (chunk && (delivered === chunk[0].length || i === count - 1)) {
      meters.forEach((meter, index) => meter.push(chunk[index].subarray(0, delivered)));
      delivered = 0;
    }
  }
  // One constant gain for the entire preview prevents clipping without pumping.
  const gain = 0.98 / peak;
  for (let j = 0; j < output.length; j++) output[j] *= gain;
  for (let i = 0; i < levels.length; i++) {
    const rms = Math.sqrt((power[i] * 160) / count);
    levels[i] = Math.min(255, Math.round(450 * rms));
  }
  return { output, levels, bassSwap: lowsA && lowsB ? bassSwap : null,
    colors: meters?.map(meter => meter.waveforms().overview) };
}
if (parentPort && workerData?.plan) {
  const { a, b, plan, late } = workerData;
  const result = mix(a, b, plan, late, true);
  parentPort.postMessage(result, [result.output.buffer]);
}
