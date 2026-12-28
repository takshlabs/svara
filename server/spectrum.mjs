import FFT from "fft.js";

export const audioProfileVersion = 2;
const size = 4096;
const hop = size / 2;
const hann = Float64Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
);

// Welch-style mean periodogram. Sum power across channels, never waveforms:
// opposite-polarity content is still energy in the source.
export function spectrumMeter(rate, channels) {
  const fft = new FFT(size);
  const input = new Float64Array(size);
  const output = new Float64Array(size * 2);
  const frames = Array.from({ length: channels }, () => new Float32Array(size));
  const upperHz = Math.min(20000, rate / 2);
  const start = Math.ceil((20 * size) / rate);
  const end = Math.ceil((upperHz * size) / rate);
  const mid = Math.ceil((250 * size) / rate);
  const high = Math.ceil((2000 * size) / rate);
  const power = new Float64Array(3);
  const framePower = new Float64Array(3);
  const waveform = [];
  // Four values per window. Keeping the window measurements lets each overview
  // average band power before it converts it to display color.
  const measure = (length, position) => {
    framePower.fill(0);
    let squares = 0;
    for (const frame of frames) {
      for (let j = 0; j < size; j++) {
        const value = j < length ? frame[j] : 0;
        input[j] = value * hann[j];
        squares += value * value;
      }
      fft.realTransform(output, input);
      for (let j = start; j < end; j++) {
        const bin = output[2 * j] ** 2 + output[2 * j + 1] ** 2;
        framePower[j < mid ? 0 : j < high ? 1 : 2] += bin;
        weighted += bin * j;
      }
    }
    for (let i = 0; i < 3; i++) power[i] += framePower[i];
    waveform.push(
      position,
      Math.sqrt(squares / (channels * length)),
      ...framePower,
    );
  };

  let filled = 0;
  let windows = 0;
  let weighted = 0;
  let sampleCount = 0;
  return {
    push(samples) {
      sampleCount += samples.length / channels;
      for (let i = 0; i < samples.length;) {
        for (let c = 0; c < channels; c++) frames[c][filled] = samples[i++];
        if (++filled !== size) continue;
        measure(size, windows * hop + size / 2);
        for (const frame of frames) frame.copyWithin(0, hop);
        filled = hop;
        windows++;
      }
    },
    waveforms() {
      if (!sampleCount) return { full: "", overview: "" };
      if (filled && (!windows || filled > hop)) {
        // Zero-fill the last window. Center a clip shorter than one window.
        if (!windows) {
          const pad = Math.floor((size - filled) / 2);
          for (const frame of frames) {
            frame.copyWithin(pad, 0, filled);
            frame.fill(0, 0, pad);
            frame.fill(0, pad + filled);
          }
          measure(size, sampleCount / 2);
        } else {
          measure(filled, sampleCount - filled / 2);
        }
        filled = 0;
      }
      return {
        full: pack(
          waveform,
          sampleCount,
          Math.max(96, Math.min(1536, waveform.length / 5)),
        ),
        overview: pack(waveform, sampleCount, 96),
      };
    },
    finish() {
      const total = power[0] + power[1] + power[2];
      if (!(total > windows * channels * size * size * 1e-14)) return null;
      const share = (band) => +((100 * power[band]) / total).toFixed(1);
      return {
        low: start < Math.min(mid, end) ? share(0) : null,
        mid: mid < Math.min(high, end) ? share(1) : null,
        high: high < end ? share(2) : null,
        centroidHz: Math.round((weighted * rate) / (total * size)),
        upperHz,
        channels,
      };
    },
  };
}

// Each bin stores peak height and three relative strengths. Display colors
// derive from the same bass, mids and highs used by the Srāva brand kit.
function pack(frames, length, count) {
  const rmsLevels = [];
  for (let i = 1; i < frames.length; i += 5) rmsLevels.push(frames[i]);
  rmsLevels.sort((a, b) => a - b);
  const ref = Math.max(
    1e-7,
    rmsLevels[Math.floor((rmsLevels.length - 1) * 0.998)],
  );
  const bytes = Buffer.alloc(count * 4);
  const gain = [1, 1.85, 6.1];
  let frame = 0;
  for (let i = 0; i < count; i++) {
    const start = frame;
    const end = ((i + 1) * length) / count;
    const power = [0, 0, 0];
    let rms = 0;
    while (frame < frames.length && frames[frame] < end) {
      rms = Math.max(rms, frames[frame + 1]);
      for (let b = 0; b < 3; b++) power[b] += frames[frame + 2 + b];
      frame += 5;
    }
    if (frame === start) {
      // Keep short clips continuous when there are more bins than windows.
      const before = frame - 5,
        center = end - length / (2 * count);
      const closest =
        frame >= frames.length ||
        (before >= 0 && center - frames[before] <= frames[frame] - center)
          ? before
          : frame;
      rms = frames[closest + 1];
      for (let b = 0; b < 3; b++) power[b] = frames[closest + 2 + b];
    }
    if (rms < Math.max(1e-6, ref * 0.001)) continue;
    const mix = power.map((value, b) => Math.sqrt(value) * gain[b]);
    const max = Math.max(...mix);
    if (!max) continue;
    bytes[i * 4] = Math.round(255 * Math.min(1, rms / ref) ** 0.74);
    for (let b = 0; b < 3; b++)
      bytes[i * 4 + 1 + b] = Math.round(255 * (mix[b] / max) ** 2.25);
  }
  return bytes.toString("base64");
}
