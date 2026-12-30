// Edition 03. The first seven palettes and seeds are the reference sample sleeves.
export const palettes = [
  ["#FF6B47", "#C9184A", "#2B091D"],
  ["#C2F2FA", "#314CFF", "#061542"],
  ["#A78BFA", "#4C1D95", "#150B2E"],
  ["#FBBF24", "#EA580C", "#2E1205"],
  ["#79E6BF", "#0D9488", "#052E2B"],
  ["#60A5FA", "#314CFF", "#081038"],
  ["#E2E8F0", "#94A3B8", "#1E293B"],
  ["#664BFF", "#B74834", "#391935"],
  ["#E86D99", "#8529B1", "#260E54"],
  ["#66CDFF", "#09749D", "#013453"],
  ["#77E7BF", "#13994D", "#064829"],
  ["#AEDAFF", "#80A1B4", "#263846"],
];

// Polar standing waves. Keep the same contour at thumbnail and inspector sizes.
export function sleeve(seed, palette = palettes[seed % palettes.length]) {
  const [light, mid, shade] = palette;
  const n = 3 + seed % 4, m = 2 + seed % 3;
  let paths = "";
  for (let ring = 0; ring < 14; ring++) {
    const u = ring / 13;
    const phase = 2.2 * u + seed * 0.1;
    let d = "";
    for (let i = 0; i < 120; i++) {
      const theta = i * Math.PI / 60;
      const r = (18 + 33 * u) * (0.72 + 0.17 * Math.cos(n * theta + phase)
        + 0.11 * Math.cos(m * theta - phase * 0.5));
      d += (i ? "L" : "M") + (50 + r * Math.cos(theta)).toFixed(2) + "," + (50 + r * Math.sin(theta)).toFixed(2);
    }
    paths += `<path d="${d}Z" stroke="${ring % 2 ? "#fff" : light}" opacity="${(0.22 + u * 0.5).toFixed(2)}"/>\n`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="600" height="600">
<radialGradient id="s" cx="30%" cy="28%" r="100%"><stop stop-color="${light}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${shade}"/></radialGradient>
<rect width="100" height="100" fill="url(#s)"/>
<g fill="none" stroke="#fff" stroke-width=".3" opacity=".14"><circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="36"/></g>
<g fill="none" stroke-width=".85" stroke-linejoin="round">${paths}</g>
<circle cx="50" cy="50" r="3" fill="#FF6B47"/></svg>`;
}
