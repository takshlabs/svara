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
const palettes = [
  ["#171044", "#7d46c8", "#ff7d77", "#ffce89", "#1b102f"],
  ["#102832", "#14657d", "#48d8d6", "#dbf4df", "#081d29"],
  ["#150d14", "#452124", "#ec5027", "#f8b170", "#170c14"],
  ["#34234f", "#cb6f86", "#ffa95d", "#ffeabc", "#21132a"],
  ["#0f193d", "#413799", "#9678f9", "#f6c4fa", "#151338"],
  ["#1f2325", "#64676b", "#a7acae", "#f7f3ec", "#15181d"],
  ["#231933", "#963041", "#f73069", "#ffb788", "#190e19"],
  ["#102724", "#346562", "#95bca1", "#f4e7ac", "#0b221b"],
  ["#211634", "#593080", "#be65b6", "#ffdce3", "#22102a"],
  ["#10142c", "#0b469a", "#1698e5", "#87f1ff", "#03192a"],
];
// Film grain values, made once per size: a seed only shifts where the pattern starts.
const grains = new Map();
function grain(res) {
  if (!grains.has(res)) {
    let r = 12345;
    const rnd = () => (r = (Math.imul(1664525, r) + 1013904223) >>> 0) / 4294967296;
    const noise = new Int8Array(Math.min(res * res, 65536) + 1009);
    for (let i = 0; i < noise.length; i++) noise[i] = (rnd() + rnd() - 1) * 34;
    grains.set(res, noise);
  }
  return grains.get(res);
}
function create(seed, res) {
  const id = seed + "-" + res;
  if (cache.has(id)) return cache.get(id);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = res;
  // CPU-backed: the grain pass reads the pixels back once.
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.scale(res / 600, res / 600);
  let r = seed + 37;
  const rnd = () =>
    (r = (Math.imul(1664525, r) + 1013904223) >>> 0) / 4294967296;
  const p = palettes[seed % 10];
  const grad = (a, b, ...colors) => {
    const g = c.createLinearGradient(0, a, 0, b);
    colors.forEach((color, i) =>
      g.addColorStop(i / (colors.length - 1), color),
    );
    return g;
  };
  c.fillStyle = grad(0, 430, p[0], p[1], p[2], p[3]);
  c.fillRect(0, 0, 600, 600);
  function circle(x, y, rad, color) {
    c.beginPath();
    c.arc(x, y, rad, 0, Math.PI * 2);
    c.fillStyle = color;
    c.fill();
  }
  function ridge(y, k, fill) {
    c.beginPath();
    c.moveTo(0, 600);
    const shift = rnd() * 20;
    let walk = 0;
    for (let x = 0; x <= 600; x++) {
      walk = walk * 0.994 + (rnd() - 0.5) * 5;
      c.lineTo(
        x,
        y +
          walk -
          ((x - 300) ** 2 / 90000) * 100 +
          Math.sin(x * 0.016 + shift) * 29 +
          Math.sin(x * 0.05 + shift) * 6 +
          Math.sin(x * 0.006 + shift) * k,
      );
    }
    c.lineTo(600, 600);
    c.fillStyle = fill;
    c.fill();
  }
  switch (seed % 8) {
    case 0:
    case 3:
      for (let i = 0; i < 480; i++)
        circle(rnd() * 600, rnd() * 320, rnd() * 1.3, "#ffffff88");
      const sun = seed % 8 === 0 ? 300 : 425;
      const glow = c.createRadialGradient(sun, 275, 100, sun, 275, 310);
      glow.addColorStop(0, "#ff996399");
      glow.addColorStop(1, "#ffa68a00");
      circle(sun, 275, 310, glow);
      circle(
        sun,
        270,
        seed % 8 === 0 ? 145 : 83,
        grad(120, 395, "#fff7ce", "#ffcd83", "#ff6964"),
      );
      for (let i = 0; i < 7; i++) {
        c.globalAlpha = 0.29 + 0.115 * i;
        ridge(
          369 + i * 30,
          35,
          grad(300, 570, seed % 8 === 0 ? "#311245" : p[1], p[4], "#090716"),
        );
      }
      c.globalAlpha = 1;
      break;
    case 1:
      for (let i = 0; i < 16; i++)
        ridge(
          160 + i * 36,
          85,
          grad(85 + i * 36, 275 + i * 36, p[3], p[2], p[1], p[0]),
        );
      break;
    case 2:
    case 5:
      c.fillStyle = p[4];
      c.fillRect(0, 0, 600, 600);
      c.translate(300, 300);
      for (let i = 0; i < 62; i++) {
        c.rotate(0.115);
        c.strokeStyle = i % 3 === 0 ? p[3] : p[2];
        c.lineWidth = (i % 5) + 1;
        c.strokeRect(-70 - i * 3, -70 - i * 3, 140 + i * 6, 140 + i * 6);
      }
      break;
    case 4:
    case 7:
      c.fillStyle = p[0];
      c.fillRect(0, 0, 600, 600);
      for (let j = 0; j < 210; j++) {
        c.beginPath();
        c.strokeStyle = grad(40, 560, p[1], p[3], p[2], p[1]);
        c.lineWidth = 1.6;
        c.moveTo(-20, j * 2 + 110);
        c.bezierCurveTo(240, 700 - j * 3, 300, j * 4 - 250, 650, 510 - j * 2);
        c.stroke();
      }
      break;
    default:
      circle(300, 300, 220, grad(180, 520, p[0], p[2], p[3]));
      for (let i = 0; i < 15; i++) {
        c.fillStyle = p[4];
        c.fillRect(0, 340 + 18 * i, 600, i * 1.6);
      }
  }
  const data = c.getImageData(0, 0, res, res);
  const noise = grain(res);
  const shift = seed % 997;
  const pixels = data.data;
  for (let j = 0, n = noise.length; j < pixels.length; j += 4) {
    const v = noise[(j / 4 + shift) % n];
    pixels[j] += v;
    pixels[j + 1] += v;
    pixels[j + 2] += v;
  }
  c.putImageData(data, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.92);
  if (cache.size > 180) cache.delete(cache.keys().next().value);
  cache.set(id, url);
  return url;
}
const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 1));
const cancelIdle = window.cancelIdleCallback ?? clearTimeout;
// Ready-made sources (stored art, demo covers, cached drawings) show at once. A new drawing is made when the browser is
// idle, so moving through tracks never waits for it; the palette colours stand in meanwhile.
function ready(t, size) {
  if (t.art) return "/art?id=" + t.id;
  const demoIndex = t.demo ? /^demo-(\d+)$/.exec(t.id)?.[1] : undefined;
  return demoCovers[demoIndex] ?? cache.get(t.seed + "-" + size);
}
export function Art({ t, onLoad, big = false, size = big ? 600 : 100 }) {
  const key = t.seed + "-" + size;
  const now = ready(t, size);
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    if (now) return;
    const job = idle(() => setDrawn({ key, src: create(t.seed, size) }), { timeout: 120 });
    return () => cancelIdle(job);
  }, [key, now]);
  const src = now ?? (drawn?.key === key ? drawn.src : undefined);
  const p = palettes[(t.seed >>> 0) % 10];
  return (
    <img
      onLoad={onLoad}
      className="art"
      draggable="false"
      alt=""
      src={src}
      style={src ? undefined : { background: `linear-gradient(160deg, ${p[1]}, ${p[2]} 60%, ${p[0]})` }}
    />
  );
}
