import { useLayoutEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";

const defaults = {
  base: { l: 0.205, c: 0.006, h: 47 },
  accent: { l: 0.71, c: 0.15, h: 258 },
  contrast: 68,
};
const bounds = {
  base: { l: [0.15, 0.28, 0.005], c: [0, 0.018, 0.001], h: [0, 360, 1] },
  accent: { l: [0.6, 0.82, 0.005], c: [0.08, 0.22, 0.005], h: [0, 360, 1] },
};
const key = "srava.shell.v1";
function read() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(key) || window.sravaShell || "{}");
  } catch {}
  const mode = ["legacy", "linear"].includes(saved?.mode)
    ? saved.mode
    : __SHELL_DEV__
      ? "linear"
      : "legacy";
  const tokens = structuredClone(defaults);
  for (const [name, channels] of Object.entries(bounds)) {
    for (const [channel, [min, max]] of Object.entries(channels)) {
      const n = saved?.tokens?.[name]?.[channel];
      if (Number.isFinite(n) && n >= min && n <= max) tokens[name][channel] = n;
    }
  }
  const contrast = saved?.tokens?.contrast;
  if (Number.isFinite(contrast) && contrast >= 30 && contrast <= 100)
    tokens.contrast = contrast;
  return {
    mode,
    tokens,
    width: Number.isFinite(saved?.width)
      ? Math.max(300, Math.min(420, saved.width))
      : 328,
  };
}

export function useShellTheme(style) {
  const [{ mode, tokens, width }, set] = useState(read);
  const light = ["paper", "olive", "srava-light"].includes(style);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.uiShell = mode;
    root.style.setProperty("--panel-width", width + "px");
    root.dataset.polarity = light ? "light" : "dark";
    const { base, accent, contrast } = tokens;
    const color = (v, l) => "oklch(" + l + " " + v.c + " " + v.h + ")";
    root.style.setProperty(
      "--ui-base",
      color(base, light ? 1.13 - base.l : base.l),
    );
    root.style.setProperty(
      "--ui-accent",
      color(accent, light ? 1.16 - accent.l : accent.l),
    );
    root.style.setProperty("--ui-contrast", String(contrast));
    const json = JSON.stringify({ mode, tokens, width });
    try {
      localStorage.setItem(key, json);
    } catch {}
    // WKWebView serves a different local origin each time the app starts.
    window.webkit?.messageHandlers?.shellPreferences?.postMessage({
      mode,
      light,
      json,
    });
    // The Windows shell matches its title bar to the page polarity.
    window.chrome?.webview?.postMessage({ type: "shellPreferences", mode, light });
  }, [mode, tokens, light, width]);
  return {
    linear: mode === "linear",
    mode,
    tokens,
    width,
    setWidth: (width) => set({ mode, tokens, width }),
    setMode: (mode) => set({ mode, tokens, width }),
    setTokens: (tokens) => set({ mode, tokens, width }),
  };
}

function exportTokens(tokens) {
  const data = JSON.stringify(tokens, null, 2);
  const filename = "srava-tokens.json";
  const save = window.webkit?.messageHandlers?.save;
  if (save) return save.postMessage({ data, filename });
  const a = document.createElement("a");
  a.download = filename;
  a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ShellTools({
  theme: { mode, linear, setMode, tokens, setTokens },
}) {
  const [expanded, expand] = useState(false);
  const next = linear ? "legacy" : "linear";
  function slider(title, value, [min, max, step], change) {
    return (
      <label key={title}>
        {title}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={title}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
        <output>{value}</output>
      </label>
    );
  }
  return (
    <aside className="shell-tools" aria-label="Shell development tools">
      {expanded && (
        <section>
          <strong>Token Inspector</strong>
          {Object.entries(bounds).map(([name, channels]) => (
            <fieldset key={name}>
              <legend>{name}</legend>
              {Object.entries(channels).map(([channel, range]) =>
                slider(
                  name +
                    " " +
                    { l: "lightness", c: "chroma", h: "hue" }[channel],
                  tokens[name][channel],
                  range,
                  (n) =>
                    setTokens({
                      ...tokens,
                      [name]: { ...tokens[name], [channel]: n },
                    }),
                ),
              )}
            </fieldset>
          ))}
          {slider("contrast", tokens.contrast, [30, 100, 1], (contrast) =>
            setTokens({ ...tokens, contrast }),
          )}
          <div>
            <button onClick={() => setTokens({ ...tokens, contrast: 100 })}>
              High contrast
            </button>
            <button onClick={() => setTokens(defaults)}>Reset</button>
            <button onClick={() => exportTokens(tokens)}>Export JSON</button>
          </div>
        </section>
      )}
      <div>
        <button
          aria-label={"Use " + next + " shell"}
          title={"Use " + next + " shell"}
          onClick={() => setMode(next)}
        >
          {mode}
        </button>
        <button
          aria-expanded={expanded}
          aria-label="Token Inspector"
          onClick={() => expand(!expanded)}
        >
          <SlidersHorizontal size={13} />
        </button>
      </div>
    </aside>
  );
}
