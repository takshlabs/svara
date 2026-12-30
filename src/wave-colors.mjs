// Waveform colors shared by the track table, the inspector and the player lanes.

// Low, mid and high strength (0..1, the strongest band at 1) to a display color. Red carries the lows, green the mids
// and blue the highs, as in the Rekordbox RGB waveform.
export function bandRgb(r, g, b, light) {
  const rgb = light
    ? [14 + 234 * r, 10 + 166 * g, 30 + 225 * b + 35 * g * (1 - b)]
    : [35 + 220 * r, 38 + 217 * g + 38 * b * (1 - g), 51 + 204 * b + 33 * r * (1 - b)];
  const scale = light ? Math.min(1, 130 / (rgb[0] * 0.213 + rgb[1] * 0.715 + rgb[2] * 0.072)) : 1;
  return "rgb(" + rgb.map((value) => Math.min(255, Math.round(value * scale))).join(",") + ")";
}

// CDJ-3000 3-Band colors: blue lows, amber mids, white highs. Light surfaces get a dark high band.
export const THREE_BAND = Object.freeze({
  dark: Object.freeze({ low: "rgb(32,110,255)", mid: "rgb(242,170,50)", high: "rgb(250,250,255)" }),
  light: Object.freeze({ low: "rgb(20,80,220)", mid: "rgb(214,128,20)", high: "rgb(40,40,52)" }),
});

export const WAVEFORM_MODES = Object.freeze(["rgb", "3band"]);

const THREE_BAND_RGB = Object.freeze({
  dark: [
    [32, 110, 255],
    [242, 170, 50],
    [250, 250, 255],
  ],
  light: [
    [20, 80, 220],
    [214, 128, 20],
    [40, 40, 52],
  ],
});

// One 3-Band color for a column with low, mid and high shares (0..1). Squared weights keep the strongest band's
// color clear, so a bass column stays blue and a hat column stays white.
export function threeBandRgb(low, mid, high, light) {
  const palette = THREE_BAND_RGB[light ? "light" : "dark"];
  const weights = [low, mid, high].map((v) => Math.max(0, v) ** 2);
  const total = weights[0] + weights[1] + weights[2];
  if (!total) return "rgb(" + palette[0].join(",") + ")";
  const mix = [0, 1, 2].map((c) =>
    Math.round((weights[0] * palette[0][c] + weights[1] * palette[1][c] + weights[2] * palette[2][c]) / total),
  );
  return "rgb(" + mix.join(",") + ")";
}
