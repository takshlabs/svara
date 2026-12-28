import { useId, useMemo } from "react";

export function readWave(encoded) {
  return encoded
    ? Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0))
    : new Uint8Array();
}

export function bandColor(data, index, light) {
  const r = data[index + 1] / 255,
    g = data[index + 2] / 255,
    b = data[index + 3] / 255;
  const rgb = light
    ? [14 + 234 * r, 10 + 166 * g, 30 + 225 * b + 35 * g * (1 - b)]
    : [
        35 + 220 * r,
        38 + 217 * g + 38 * b * (1 - g),
        51 + 204 * b + 33 * r * (1 - b),
      ];
  const scale = light
    ? Math.min(1, 130 / (rgb[0] * 0.213 + rgb[1] * 0.715 + rgb[2] * 0.072))
    : 1;
  return (
    "rgb(" +
    rgb.map((value) => Math.min(255, Math.round(value * scale))).join(",") +
    ")"
  );
}

export function WaveBars({
  colors,
  levels,
  width,
  height,
  baseline = height / 2,
  light,
}) {
  const id = useId();
  const rgb = useMemo(() => readWave(colors), [colors]);
  const plain = useMemo(() => readWave(levels), [levels]);
  const bandCount = rgb.length / 4;
  const count = plain.length || bandCount;
  const path = useMemo(() => {
    const step = width / count;
    const max = plain.length ? 100 : 255;
    let path = "";
    for (let i = 0; i < count; i++) {
      const value = plain.length ? plain[i] : rgb[i * 4];
      if (!value) continue;
      const peak = Math.max(0.6, Math.min(1, value / max) * (height / 2 - 1));
      const depth = baseline === height ? peak * 2 : peak;
      path += `M${((i + 0.5) * step).toFixed(2)} ${(baseline - depth).toFixed(2)}v${(2 * peak).toFixed(2)}`;
    }
    return path;
  }, [count, plain, rgb, width, height, baseline]);
  return (
    <>
      {bandCount > 0 && (
        <defs>
          <linearGradient
            id={id}
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2={width}
            y1="0"
            y2="0"
          >
            {Array.from({ length: bandCount }, (_, i) => (
              <stop
                key={i}
                offset={(i + 0.5) / bandCount}
                stopColor={bandColor(rgb, i * 4, light)}
              />
            ))}
          </linearGradient>
        </defs>
      )}
      <path
        d={path}
        fill="none"
        stroke={bandCount ? `url(#${id})` : "currentColor"}
        strokeWidth={Math.min(2, width / count || 2)}
        data-waveform={bandCount ? "rgb" : "amplitude"}
      />
    </>
  );
}

export const lightWaveform = (style) => ["paper", "olive", "srava-light"].includes(style);
