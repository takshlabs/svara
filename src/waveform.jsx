import { useId, useMemo } from "react";
import { bandRgb, threeBandRgb } from "./wave-colors.mjs";

export { bandRgb };

export function readWave(encoded) {
  return encoded
    ? Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0))
    : new Uint8Array();
}

export function bandColor(data, index, light, mode) {
  const paint = mode === "3band" ? threeBandRgb : bandRgb;
  return paint(data[index + 1] / 255, data[index + 2] / 255, data[index + 3] / 255, light);
}

export function WaveBars({
  colors,
  levels,
  width,
  height,
  baseline = height / 2,
  light,
  mode,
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
                stopColor={bandColor(rgb, i * 4, light, mode)}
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
        data-waveform={bandCount ? (mode === "3band" ? "3band" : "rgb") : "amplitude"}
      />
    </>
  );
}

export const lightWaveform = (style) => ["paper", "olive", "srava-light"].includes(style);
