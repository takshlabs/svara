import { build } from "esbuild";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
cpSync("public", "dist", { recursive: true });
for (const family of ["outfit", "geist-mono"]) {
  cpSync(
    `node_modules/@fontsource-variable/${family}/LICENSE`,
    `dist/${family}-LICENSE.txt`,
  );
}
await build({
  entryPoints: ["src/app.jsx"],
  bundle: true,
  loader: { ".woff2": "file", ".svg": "dataurl" },
  assetNames: "[name]",
  external: ["/aeonik-fono-regular.otf"],
  minify: true,
  legalComments: "external",
  outfile: "dist/app.js",
  jsx: "automatic",
  target: ["safari17", "chrome116"],
});

// The commercial interface font is optional in local checkouts.
if (!existsSync("public/aeonik-fono-regular.otf")) {
  const css = readFileSync("dist/app.css", "utf8");
  writeFileSync("dist/app.css", css
    .replace(/@font-face\{[^}]*aeonik-fono[^}]*\}/i, "")
    .replaceAll("Aeonik Fono", "Outfit"));
}
