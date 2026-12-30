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
// Each interface style tints the Compact shell: a hint of the style's ground in the neutral surfaces, and the
// style's accent. The values stay inside the bounds above, so the surfaces stay neutral and the text keeps its
// contrast. Values are for dark polarity; light styles mirror the lightness (see useShellTheme).
export const tints = Object.freeze({
  srava: { base: { c: 0.018, h: 272 }, accent: { l: 0.66, c: 0.19, h: 268 } },
  "srava-light": { base: { c: 0.012, h: 276 }, accent: { l: 0.64, c: 0.22, h: 268 } },
  studio: { base: { c: 0.012, h: 287 }, accent: { l: 0.8, c: 0.12, h: 54 } },
  paper: { base: { c: 0.014, h: 129 }, accent: { l: 0.74, c: 0.08, h: 137 } },
  olive: { base: { c: 0.016, h: 117 }, accent: { l: 0.74, c: 0.09, h: 135 } },
  ink: { base: { c: 0, h: 0 }, accent: { l: 0.82, c: 0.2, h: 158 } },
  prism: { base: { c: 0.01, h: 298 }, accent: { l: 0.77, c: 0.14, h: 44 } },
  jade: { base: { c: 0.018, h: 182 }, accent: { l: 0.82, c: 0.12, h: 160 } },
  ember: { base: { c: 0.008, h: 30 }, accent: { l: 0.73, c: 0.17, h: 45 } },
  aurora: { base: { c: 0.018, h: 258 }, accent: { l: 0.82, c: 0.1, h: 357 } },
  wave: { base: { c: 0.016, h: 301 }, accent: { l: 0.77, c: 0.15, h: 356 } },
});
// The style's tint with the person's contrast. Token Inspector edits replace it until Reset.
export function styleTokens(style, contrast = defaults.contrast) {
  const tint = tints[style] ?? defaults;
  // Compact keeps its own surface lightness; the style only tints it.
  return { base: { ...tint.base, l: defaults.base.l }, accent: { ...tint.accent }, contrast };
}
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
    // Tokens from the Token Inspector. Without them the shell follows the interface style.
    custom: saved?.custom === true,
    width: Number.isFinite(saved?.width)
      ? Math.max(300, Math.min(420, saved.width))
      : 328,
  };
}

export function useShellTheme(style) {
  const [state, set] = useState(read);
  const { mode, width, custom } = state;
  const light = ["paper", "olive", "srava-light"].includes(style);
  const tokens = custom ? state.tokens : styleTokens(style, state.tokens.contrast);
  const tokenKey = JSON.stringify(tokens);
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
    const json = JSON.stringify({ mode, tokens: state.tokens, custom, width });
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
  }, [mode, tokenKey, custom, light, width]);
  return {
    linear: mode === "linear",
    mode,
    tokens,
    custom,
    width,
    setWidth: (width) => set({ ...state, width }),
    setMode: (mode) => set({ ...state, mode }),
    setTokens: (tokens) => set({ ...state, tokens, custom: true }),
    setContrast: (contrast) => set({ ...state, tokens: { ...state.tokens, contrast } }),
    resetTokens: () => set({ ...state, tokens: structuredClone(defaults), custom: false }),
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
  theme: { mode, linear, setMode, tokens, setTokens, setContrast, resetTokens, custom },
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
          {slider("contrast", tokens.contrast, [30, 100, 1], setContrast)}
          <p>{custom ? "Custom tokens" : "Tokens from the interface style"}</p>
          <div>
            <button onClick={() => setContrast(100)}>
              High contrast
            </button>
            <button onClick={resetTokens}>Reset</button>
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
