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
  // Keep a bounded time series alongside the existing whole-track totals.
  const history = [];
  const previous = [0, 0, 0];
  let stride = 8;
  function capture() {
    history.push(previous.map((value, i) => {
      previous[i] = power[i];
      return power[i] - value;
    }));
    if (history.length === 2048) {
      for (let i = 0; i < 1024; i++)
        history[i] = history[i * 2].map((v, j) => v + history[i * 2 + 1][j]);
      history.length = 1024;
      stride *= 2;
    }
  }
  let filled = 0;
  let windows = 0;
  let weighted = 0;
  return {
    push(samples) {
      for (let i = 0; i < samples.length;) {
        for (let c = 0; c < channels; c++) frames[c][filled] = samples[i++];
        if (++filled !== size) continue;
        for (const frame of frames) {
          for (let j = 0; j < size; j++) input[j] = frame[j] * hann[j];
          fft.realTransform(output, input);
          for (let j = start; j < end; j++) {
            const bin = output[2 * j] ** 2 + output[2 * j + 1] ** 2;
            power[j < mid ? 0 : j < high ? 1 : 2] += bin;
            weighted += bin * j;
          }
          frame.copyWithin(0, hop);
        }
        filled = hop;
        windows++;
        if (windows % stride === 0) capture();
      }
    },
    bands() {
      const bins = history.slice();
      if (windows % stride) bins.push(previous.map((v, i) => power[i] - v));
      return bins.map(bin => {
        const max = Math.max(...bin);
        return max > 0 ? bin.indexOf(max) : 3;
      }).join("");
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
