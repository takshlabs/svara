// Canvas drawing for the player lanes (src/lanes.jsx). Every coordinate is a whole device pixel, so lines stay sharp
// at any zoom and the grid never shimmers against the waveform. Nothing here touches React.
import { bandRgb, THREE_BAND } from "./wave-colors.mjs";
import { barBeatAt, beatsBetween } from "./beatgrid.mjs";
import { cueRgb, inkOn, isHot, isLoop, rgbCss, slotLetter } from "./cue-standards.mjs";

// Width of one cached waveform tile, in device pixels.
export const TILE = 512;

// Lane data: four bytes per column (peak, low, mid, high) at `rate` columns a second. `bands` tells how to read the
// last three bytes: "level" (detail measurement, each band on the peak scale), "share" (full-track colors, the
// strongest band at 255) or null (amplitude only).
/** @param {{ detail?: any, rgb?: any, wave?: any }} sources @param {number} duration */
export function laneData({ detail, rgb, wave } = {}, duration) {
  if (detail?.bytes?.length >= 4 && detail.rate > 0)
    return {
      rate: detail.rate, columns: detail.bytes.length >> 2, bytes: detail.bytes,
      bands: "level", kind: detail.pcm ? "pcm" : "detail", pcm: detail.pcm,
    };
  if (!(duration > 0)) return null;
  if (rgb?.length >= 4)
    return { rate: (rgb.length >> 2) / duration, columns: rgb.length >> 2, bytes: rgb, bands: "share", kind: "rgb" };
  if (wave?.length) {
    const bytes = new Uint8Array(wave.length * 4);
    for (let i = 0; i < wave.length; i++) bytes[4 * i] = Math.round(Math.min(100, Math.max(0, +wave[i] || 0)) * 2.55);
    return { rate: wave.length / duration, columns: wave.length, bytes, bands: null, kind: "amplitude" };
  }
  return null;
}

// Detail bytes hold (level × DETAIL_GAIN) ** DETAIL_CURVE (server/detail-wave.mjs). Squared linear levels per byte,
// so a pixel can sum band energy over its columns.
export const DETAIL_GAIN = Object.freeze([1, 1.35, 2.1]);
export const DETAIL_CURVE = 0.8;
const ENERGY = DETAIL_GAIN.map((gain) =>
  Float32Array.from({ length: 256 }, (_, byte) => ((byte / 255) ** (1 / DETAIL_CURVE) / gain) ** 2),
);
// Band weights and contrast that make detail colors match the full-track colors (fitted on the sample tracks).
const COLOR_WEIGHT = [1, 1.3, 3.1];
const COLOR_CONTRAST = 2.25;

// Eight values per pixel column: the peak and the three band peaks (0..255), the three band energies, and the
// number of data columns summed.
export const STRIDE = 8;

// Reduce lane data to `count` pixel columns from pixel `start`, at `pps` pixels a second. Heights keep the loudest
// data column, so no transient is lost; colors sum band energy over the pixel, as the full-track colors do.
export function reduceColumns(data, start, count, pps) {
  const out = new Float32Array(STRIDE * count);
  if (!data || !(pps > 0)) return out;
  const { bytes, rate, columns, pcm } = data;
  const level = data.bands === "level";
  // Native peak columns have fixed source-frame boundaries, including a partial last column.
  const columnAt = pcm
    ? (time) => Math.floor(time * pcm.sampleRate / pcm.framesPerColumn)
    : (time) => Math.floor(time * rate);
  for (let j = 0; j < count; j++) {
    const t0 = (start + j) / pps;
    let c0 = columnAt(t0);
    let c1 = columnAt(t0 + 1 / pps);
    if (c1 <= c0) c1 = c0 + 1;
    if (c1 <= 0 || c0 >= columns) continue;
    if (c0 < 0) c0 = 0;
    if (c1 > columns) c1 = columns;
    let p = 0,
      l = 0,
      m = 0,
      h = 0,
      el = 0,
      em = 0,
      eh = 0;
    for (let c = c0; c < c1; c++) {
      const o = 4 * c;
      const bl = bytes[o + 1],
        bm = bytes[o + 2],
        bh = bytes[o + 3];
      if (bytes[o] > p) p = bytes[o];
      if (bl > l) l = bl;
      if (bm > m) m = bm;
      if (bh > h) h = bh;
      if (level) {
        el += ENERGY[0][bl];
        em += ENERGY[1][bm];
        eh += ENERGY[2][bh];
      } else {
        el += bl;
        em += bm;
        eh += bh;
      }
    }
    const o = STRIDE * j;
    out[o] = p;
    out[o + 1] = l;
    out[o + 2] = m;
    out[o + 3] = h;
    out[o + 4] = el;
    out[o + 5] = em;
    out[o + 6] = eh;
    out[o + 7] = c1 - c0;
  }
  return out;
}

// RGB display color of one reduced column.
export function columnColor(cols, o, bands, light) {
  let r, g, b;
  if (bands === "level") {
    r = Math.sqrt(cols[o + 4]) * COLOR_WEIGHT[0];
    g = Math.sqrt(cols[o + 5]) * COLOR_WEIGHT[1];
    b = Math.sqrt(cols[o + 6]) * COLOR_WEIGHT[2];
    const max = Math.max(r, g, b);
    if (!max) return bandRgb(0, 0, 0, light);
    return bandRgb((r / max) ** COLOR_CONTRAST, (g / max) ** COLOR_CONTRAST, (b / max) ** COLOR_CONTRAST, light);
  }
  // Full-track colors already hold shares (the strongest band at 255): average them over the pixel.
  r = cols[o + 4];
  g = cols[o + 5];
  b = cols[o + 6];
  const max = Math.max(r, g, b);
  return max ? bandRgb(r / max, g / max, b / max, light) : bandRgb(0, 0, 0, light);
}

// Reduced columns as a mirrored waveform, one pixel each, from x0. "3band" layers lows, mids and highs.
export function paintColumns(g, cols, count, { x0 = 0, height, mode, light, ink, bands }) {
  const mid = height / 2;
  const scale = Math.max(1, height / 2 - 1) / 255;
  if (mode === "3band" && bands) {
    const palette = light ? THREE_BAND.light : THREE_BAND.dark;
    const colors = [palette.low, palette.mid, palette.high];
    const levels = [0, 0, 0],
      order = [0, 1, 2];
    for (let j = 0; j < count; j++) {
      const o = STRIDE * j;
      if (!cols[o]) continue;
      for (let b = 0; b < 3; b++)
        // Layer heights follow band energy (RMS over the pixel), so a wide pixel does not stack every peak.
        levels[b] =
          bands === "level"
            ? 255 * Math.min(1, Math.sqrt(cols[o + 4 + b] / (cols[o + 7] || 1)) * DETAIL_GAIN[b]) ** DETAIL_CURVE
            : (cols[o] * cols[o + 1 + b]) / 255;
      // Tallest band first, so every band stays visible as a nested layer.
      order.sort((a, b) => levels[b] - levels[a]);
      for (const b of order) {
        if (levels[b] < 1) continue;
        const half = Math.max(0.5, levels[b] * scale);
        g.fillStyle = colors[b];
        g.fillRect(x0 + j, mid - half, 1, 2 * half);
      }
    }
    return;
  }
  let last = "";
  for (let j = 0; j < count; j++) {
    const o = STRIDE * j;
    if (!cols[o]) continue;
    const color = bands ? columnColor(cols, o, bands, light) : ink;
    if (color !== last) g.fillStyle = last = color;
    const half = Math.max(0.5, cols[o] * scale);
    g.fillRect(x0 + j, mid - half, 1, 2 * half);
  }
}

export function renderTile(tile, index, { data, pps, height, mode, light, ink }) {
  const g = tile.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, tile.width, tile.height);
  if (data) paintColumns(g, reduceColumns(data, index * TILE, TILE, pps), TILE, { height, mode, light, ink, bands: data.bands });
}

const odd = (n) => ((n % 2) + 2) % 2 === 1;

function flag(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, [0, r, r, 0]);
  else g.rect(x, y, w, h);
  g.fill();
}

function triangle(g, x, base, size, height) {
  g.beginPath();
  g.moveTo(x - size, base);
  g.lineTo(x + size, base);
  g.lineTo(x, base - height);
  g.closePath();
  g.fill();
}

// One frame of the moving lane. `origin` is the device pixel of the left edge on the track axis, `pps` device pixels
// a second. Returns the cue hit areas in device pixels.
export function drawLane(g, f) {
  const { width: W, height: H, dpr, origin, pps, duration, colors } = f;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  if (!(pps > 0)) return [];
  const X = (time) => Math.floor(time * pps) - origin;
  const from = origin / pps,
    to = (origin + W) / pps;
  const start = Math.max(0, X(0)),
    end = Math.min(W, X(duration || 0));
  const px = Math.max(1, Math.round(dpr));
  // No grid before the start or after the end of the track, as on a CDJ.
  const beats =
    f.grid && end > start
      ? beatsBetween(f.grid, Math.max(0, from) - 1e-3, Math.min(duration, to) + 1e-3, 4096).filter(
          (b) => b.time > -1e-6 && b.time <= duration,
        )
      : [];

  // Alternate 8-bar phrases get a faint wash, so the phrase structure reads at a glance.
  if (f.grid && end > start) {
    g.fillStyle = colors.wash;
    let left = start,
      bar = null;
    for (const b of beats) {
      if (!b.downbeat) continue;
      const x = Math.min(end, Math.max(start, X(b.time)));
      if (odd(Math.floor((bar ?? b.barIndex - 1) / 8)) && x > left) g.fillRect(left, 0, x - left, H);
      left = x;
      bar = b.barIndex;
    }
    if (bar === null) {
      const at = barBeatAt(f.grid, Math.max(0, from));
      bar = at ? (at.bar > 0 ? at.bar - 1 : at.bar) : 0;
    }
    if (odd(Math.floor(bar / 8)) && end > left) g.fillRect(left, 0, end - left, H);
  }

  if (f.tile && end > start) {
    const first = Math.floor((origin + start) / TILE),
      last = Math.floor((origin + end - 1) / TILE);
    for (let i = first; i <= last; i++) {
      const tile = f.tile(i);
      if (tile) g.drawImage(tile, i * TILE - origin, 0);
    }
  }

  // The played part is dimmed, as on the CDJ-3000.
  if (f.needle > start) {
    g.fillStyle = colors.played;
    g.fillRect(start, 0, Math.min(f.needle, end) - start, H);
  }

  if (beats.length) {
    const seconds = 60 / (f.bpm || 120);
    const beatPx = pps * seconds;
    const tick = Math.round(4 * dpr);
    const heavy = Math.max(1, Math.round(1.25 * dpr));
    for (const b of beats) {
      const x = X(b.time);
      if (x < -heavy || x >= W) continue;
      if (b.downbeat) {
        g.globalAlpha = 0.85;
        g.fillStyle = colors.downbeat;
        g.fillRect(x, 0, heavy, H);
      } else if (beatPx >= 5 * dpr) {
        g.fillStyle = colors.beat;
        g.globalAlpha = 0.16;
        g.fillRect(x, 0, px, H);
        g.globalAlpha = 0.7;
        g.fillRect(x, 0, px, tick);
        g.fillRect(x, H - tick, px, tick);
      }
    }
    g.globalAlpha = 1;
    // Bar numbers sit right of the downbeat, thinned to every 2nd, 4th… bar when they would touch.
    const barPx = beatPx * (f.meter || 4);
    let every = 1;
    while (every < 64 && every * barPx < 30 * dpr) every *= 2;
    g.font = `600 ${Math.round(9 * dpr)}px ${f.dataFont}`;
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.lineJoin = "round";
    g.lineWidth = Math.round(3 * dpr);
    g.strokeStyle = colors.halo;
    g.fillStyle = colors.label;
    const baseline = H - Math.round(3 * dpr);
    for (const b of beats) {
      if (!b.downbeat || ((b.barIndex % every) + every) % every) continue;
      const x = X(b.time) + Math.round(4 * dpr);
      if (x > W || x < -Math.round(28 * dpr)) continue;
      g.strokeText(String(b.bar), x, baseline);
      g.fillText(String(b.bar), x, baseline);
    }
  }

  const cues = f.cues || [];
  for (const cue of cues) {
    if (!isLoop(cue)) continue;
    const a = X(cue.time),
      b = X(cue.end);
    if (b < 0 || a > W) continue;
    const w = Math.max(px, Math.round(1.5 * dpr)),
      arm = Math.round(5 * dpr);
    g.fillStyle = rgbCss(cueRgb(cue, f.cueMode));
    g.globalAlpha = 0.18;
    g.fillRect(a, 0, Math.max(w, b - a), H);
    g.globalAlpha = 0.95;
    for (const [x, dir] of [
      [a, 1],
      [b - w, -1],
    ]) {
      g.fillRect(x, 0, w, H);
      g.fillRect(dir > 0 ? x : x + w - arm, 0, arm, w);
      g.fillRect(dir > 0 ? x : x + w - arm, H - w, arm, w);
    }
  }
  g.globalAlpha = 1;

  const hits = [];
  const size = Math.round(4 * dpr),
    tall = Math.round(6 * dpr);
  // Memory cues: red triangles on the bottom edge with a faint stem, under the hot cues.
  cues.forEach((cue, index) => {
    if (isHot(cue)) return;
    const x = X(cue.time);
    if (x < -size || x > W + size) return;
    g.fillStyle = rgbCss(cueRgb(cue, f.cueMode));
    g.globalAlpha = 0.55;
    g.fillRect(x, 0, px, H);
    g.globalAlpha = 1;
    triangle(g, x + px / 2, H, size, tall);
    hits.push({ x: x - size - px, y: H - tall - 2 * px, w: 2 * (size + px) + px, h: tall + 2 * px, index });
  });
  // Hot cues: a lettered flag on the top edge and a stem through the lane.
  const badge = Math.round(13 * dpr),
    radius = Math.round(4 * dpr);
  g.font = `700 ${Math.round(9 * dpr)}px ${f.uiFont}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  cues.forEach((cue, index) => {
    if (!isHot(cue)) return;
    const x = X(cue.time);
    if (x < -badge || x > W) return;
    const rgb = cueRgb(cue, f.cueMode);
    g.fillStyle = rgbCss(rgb);
    g.fillRect(x, 0, px, H);
    flag(g, x, 0, badge, badge, radius);
    g.fillStyle = inkOn(rgb);
    g.fillText(slotLetter(cue.num), x + Math.round(badge / 2) + px / 2, Math.round(badge / 2) + 0.5);
    hits.push({ x: x - px, y: 0, w: badge + 2 * px, h: badge + px, index });
  });

  // The needle: a 2 px line with caps, over a soft glow.
  const nw = Math.max(2, Math.round(2 * dpr));
  const nx = f.needle - (nw >> 1);
  g.fillStyle = colors.glow;
  g.globalAlpha = 0.22;
  g.fillRect(nx - 2 * px, 0, nw + 4 * px, H);
  g.globalAlpha = 1;
  g.fillStyle = colors.needle;
  g.fillRect(nx, 0, nw, H);
  const cap = Math.round(4 * dpr);
  g.beginPath();
  g.moveTo(f.needle - cap, 0);
  g.lineTo(f.needle + cap, 0);
  g.lineTo(f.needle, cap);
  g.closePath();
  g.fill();
  triangle(g, f.needle, H, cap, cap);

  if (f.hover != null && f.hover >= 0 && f.hover < W) {
    g.globalAlpha = 0.5;
    g.fillRect(f.hover, 0, px, H);
    g.globalAlpha = 1;
  }
  return hits;
}

// The whole track: waveform, loop spans, hot cue pins on the top edge and memory cues on the bottom edge.
export function drawOverview(g, f) {
  const { width: W, height: H, dpr, data, duration } = f;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  if (!(duration > 0) || !W) return;
  if (data)
    paintColumns(g, reduceColumns(data, 0, W, W / duration), W, {
      height: H,
      mode: f.mode,
      light: f.light,
      ink: f.ink,
      bands: data.bands,
    });
  const X = (time) => Math.min(W - 1, Math.max(0, Math.floor((time / duration) * W)));
  const px = Math.max(1, Math.round(dpr));
  const cues = f.cues || [];
  for (const cue of cues) {
    if (!isLoop(cue)) continue;
    g.fillStyle = rgbCss(cueRgb(cue, f.cueMode));
    g.globalAlpha = 0.3;
    g.fillRect(X(cue.time), 0, Math.max(px, X(cue.end) - X(cue.time)), H);
  }
  g.globalAlpha = 1;
  const size = Math.round(3 * dpr),
    tall = Math.round(4 * dpr),
    pin = Math.max(2, Math.round(2 * dpr));
  for (const cue of cues) {
    if (isHot(cue)) continue;
    g.fillStyle = rgbCss(cueRgb(cue, f.cueMode));
    triangle(g, X(cue.time) + px / 2, H, size, tall);
  }
  for (const cue of cues) {
    if (!isHot(cue)) continue;
    g.fillStyle = rgbCss(cueRgb(cue, f.cueMode));
    g.fillRect(X(cue.time), 0, pin, Math.round(6 * dpr));
  }
}
