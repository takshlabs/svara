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
  };
}
