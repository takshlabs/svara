import { build } from "esbuild";
import { cpSync } from "node:fs";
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
