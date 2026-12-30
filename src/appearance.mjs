export const styles = {
  srava: "Srāva",
  "srava-light": "Srāva Light",
  studio: "Studio",
  paper: "Paper",
  olive: "Olive",
  ink: "Ink Mono",
  prism: "Prism",
  jade: "Jade",
  ember: "Ember",
  aurora: "Aurora",
  wave: "Afterglow",
};
export const fonts = {
  auto: "Style default",
  fono: "Aeonik Fono",
  outfit: "Outfit",
  mono: "Geist Mono",
};
// Player preferences live with the appearance, so they follow the library and need no plan.
export const waveforms = { rgb: "RGB", "3band": "3-Band" };
export const cueColors = { colorful: "Colorful", cdj: "CDJ" };
export function appearance(value) {
  return {
    style:
      typeof value?.style === "string" && Object.hasOwn(styles, value.style)
        ? value.style
        : "srava",
    font:
      typeof value?.font === "string" && Object.hasOwn(fonts, value.font)
        ? value.font
        : "auto",
    waveform: value?.waveform === "3band" ? "3band" : "rgb",
    cueColors: value?.cueColors === "cdj" ? "cdj" : "colorful",
    // Needle position in the moving lane, in percent from the left: 25 (CDJ-3000 default) or 50.
    needle: value?.needle === 50 ? 50 : 25,
    quantize: value?.quantize !== false,
  };
}
