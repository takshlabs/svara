import { palettes, sleeve } from "./brand/sleeves.mjs";
import { useEffect, useState } from "react";
import cover1 from "./brand/track-1.svg";
import cover2 from "./brand/track-2.svg";
import cover3 from "./brand/track-3.svg";
import cover4 from "./brand/track-4.svg";
import cover5 from "./brand/track-5.svg";
import cover6 from "./brand/track-6.svg";
import cover7 from "./brand/track-7.svg";
const demoCovers = [cover1, cover2, cover3, cover4, cover5, cover6, cover7];
const cache = new Map();
function create(seed) {
  const url = "data:image/svg+xml," + encodeURIComponent(sleeve(seed));
  if (cache.size >= 180) cache.delete(cache.keys().next().value);
  cache.set(seed, url);
  return url;
}
const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 1));
const cancelIdle = window.cancelIdleCallback ?? clearTimeout;
// Ready-made sources (stored art, demo covers, cached drawings) show at once. A new drawing is made when the browser is
// idle, so moving through tracks never waits for it; the palette colours stand in meanwhile.
function ready(t, key, failed) {
  if (t.art && !failed) return "/art?id=" + t.id;
  const demoIndex = t.demo ? /^demo-(\d+)$/.exec(t.id)?.[1] : undefined;
  return demoCovers[demoIndex] ?? cache.get(key);
}
export function Art({ t, onLoad }) {
  const key = t.seed >>> 0;
  const [failed, setFailed] = useState(null);
  const now = ready(t, key, failed === t.id);
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    if (now) return;
    const job = idle(() => setDrawn({ key, src: create(key) }), { timeout: 120 });
    return () => cancelIdle(job);
  }, [key, now]);
  const src = now ?? (drawn?.key === key ? drawn.src : undefined);
  const p = palettes[key % palettes.length];
  return (
    <img
      onLoad={onLoad}
      onError={() => { if (t.art) setFailed(t.id); }}
      className="art"
      draggable="false"
      alt=""
      src={src}
      style={src ? undefined : { background: `linear-gradient(160deg, ${p[1]}, ${p[2]} 60%, ${p[0]})` }}
    />
  );
}
