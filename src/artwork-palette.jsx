import { useState, useCallback } from "react";
const cache = new Map();
function sample(image) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, 16, 16);
  const pixels = ctx.getImageData(0, 0, 16, 16).data;
  const groups = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [r, g, b] = pixels.subarray(i, i + 3);
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const group = groups.get(key) ?? [0, 0, 0, 0];
    group[0] += r;
    group[1] += g;
    group[2] += b;
    group[3]++;
    groups.set(key, group);
  }
  // Select frequent colors first, then prefer distinct clusters.
  const colors = [...groups.values()].map(([r, g, b, n]) => ({
    rgb: [r / n, g / n, b / n],
    n,
  }));
  const chosen = [];
  while (colors.length && chosen.length < 5) {
    for (const c of colors) {
      const distance = Math.min(
        128,
        ...chosen.map((other) =>
          Math.hypot(...other.map((v, i) => v - c.rgb[i])),
        ),
      );
      c.weight = c.n * distance;
    }
    colors.sort((a, b) => b.weight - a.weight);
    chosen.push(colors.shift().rgb);
  }
  if (chosen.length) while (chosen.length < 5) chosen.push(chosen.at(-1));
  return chosen.map((rgb) => "rgb(" + rgb.map(Math.round).join(" ") + ")");
}
export function useArtworkPalette(id) {
  const [loaded, set] = useState(null);
  const onLoad = useCallback(
    (e) => {
      const image = e.currentTarget;
      const colors = cache.get(id) ?? sample(image);
      cache.delete(id);
      cache.set(id, colors);
      if (cache.size > 160) cache.delete(cache.keys().next().value);
      set({ id, colors });
    },
    [id],
  );
  return [
    loaded && loaded.id === id ? loaded.colors : (cache.get(id) ?? []),
    onLoad,
  ];
}
