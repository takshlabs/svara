// Package only the local account service. Keep keys, test data and code separate.
import { cpSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
const root = "release/Preview-Service";
mkdirSync(root, { recursive: true });
for (const name of ["cloud", "desktop/preview.mjs", "test/helpers"]) {
  cpSync(name, join(root, name), {
    recursive: true,
    filter: (path) =>
      !path.includes(".wrangler") &&
      !path.includes(".dev.vars") &&
      !path.includes(".env"),
  });
}
writeFileSync(
  join(root, "Start.command"),
  `#!/bin/bash
set -e
cd "$(dirname "$0")"
export SVARA_PREVIEW_DIR="$PWD/.."
if [[ ! -f ../local.env ]]; then echo "Missing local.env. Use the preview settings that came with this build."; exit 1; fi
for n in "/Applications/Svara Pilot.app/Contents/MacOS/node" "$HOME/.local/bin/node" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [[ -x "$n" ]]; then exec "$n" desktop/preview.mjs --service-only; fi
done
echo "Install Node.js 22.13 or later."
exit 1
`,
);
chmodSync(join(root, "Start.command"), 0o755);
writeFileSync(
  join(root, "Start.cmd"),
  String.raw`@echo off
cd /d "%~dp0"
set "SVARA_PREVIEW_DIR=%CD%\.."
if not exist "..\local.env" (
 echo Missing local.env. Use the preview settings that came with this build.
 pause
 exit /b 1
)
set "NODE=%LOCALAPPDATA%\Programs\Svara Pilot\resources\bin\node.exe"
if not exist "%NODE%" set "NODE=%LOCALAPPDATA%\Programs\Taalsamhit Trial\resources\bin\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" desktop/preview.mjs --service-only
pause
`.replaceAll("\n", "\r\n"),
);
