#!/usr/bin/env bash
# Run after building dist. Set TAAL_WINDOWS_CACHE to reuse verified downloads.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f desktop/stage.mjs && -f dist/index.html ]] || { echo 'Need desktop/stage.mjs and built dist/' >&2; exit 1; }
export TMPDIR="${TAAL_SCRATCH:-${TMPDIR:-/tmp}}"
[[ $TMPDIR == /* ]] || { echo 'TAAL_SCRATCH must be absolute.' >&2; exit 1; }
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/taal-windows.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cache=${TAAL_WINDOWS_CACHE:-$TMPDIR/taal-win}
app="$work/Svara"
res="$app/resources"
mkdir -p "$cache" "$res" "$app/notices"
node desktop/stage.mjs "$res"
mkdir -p "$res/bin"

fetch() {
  local url=$1 sha=$2 file="$cache/${1##*/}"
  if [[ ! -f "$file" ]]; then
    curl -fLsS --proto '=https' --proto-redir '=https' --retry 3 "$url" -o "$work/download.part"
    mv "$work/download.part" "$file"
  fi
  printf '%s  %s\n' "$sha" "$file" | shasum -a 256 -c -
}
node=node-v24.24.0-win-x64
ff=ffmpeg-9.1-essentials_build
fetch "https://nodejs.org/dist/v24.24.0/$node.zip" 97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
fetch "https://github.com/GyanD/codexffmpeg/releases/download/9.1/$ff.zip" b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd
unzip -p "$cache/$node.zip" "$node/node.exe" > "$res/bin/node.exe"
unzip -p "$cache/$node.zip" "$node/LICENSE" > "$app/notices/Node-LICENSE.txt"
unzip -p "$cache/$ff.zip" "$ff/LICENSE" > "$app/notices/FFmpeg-LICENSE.txt"
unzip -p "$cache/$ff.zip" "$ff/README.txt" > "$app/notices/FFmpeg-README.txt"
for tool in ffmpeg ffprobe; do
  unzip -p "$cache/$ff.zip" "$ff/bin/$tool.exe" > "$res/bin/$tool.exe"
done
if [[ -n ${SVARA_CLOUD_URL:-} ]]; then
  cp desktop/account-readme.txt "$app/README.txt"
else
  cp desktop/windows-readme.txt "$app/README.txt"
fi

version=$(node -p 'require("./package.json").version')
mkdir "$work/icons"
swift -module-cache-path "$TMPDIR/taal-swift" desktop/icon.swift "$work/icons"
python3 - "$work/icons" "$work/Svara.ico" <<'PY'
from pathlib import Path
import struct
import sys

sizes = (16, 32, 128, 256)
images = [(size, (Path(sys.argv[1]) / f'icon_{size}x{size}.png').read_bytes()) for size in sizes]
offset = 6 + 16 * len(images)
with open(sys.argv[2], 'wb') as icon:
    icon.write(struct.pack('<HHH', 0, 1, len(images)))
    for size, png in images:
        icon.write(struct.pack('<BBBBHHII', size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
        offset += len(png)
    for size, png in images:
        icon.write(png)
PY

cp -R desktop/windows "$work/src"
export DOTNET_GENERATE_ASPNET_CERTIFICATE=false
"${TAAL_DOTNET:-dotnet}" publish "$work/src/Svara.Windows.csproj" -c Release -o "$app" \
  -p:Version="$version" -p:ApplicationIcon="$work/Svara.ico"
node --input-type=module - "$work/src/obj/project.assets.json" "$app" <<'JS'
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const assets = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const app = process.argv[3];
const { runtimeOptions } = JSON.parse(readFileSync(join(app, 'Svara.runtimeconfig.json'), 'utf8'));
for (const { name, version } of runtimeOptions.includedFrameworks) {
  const packageName = name.toLowerCase() + '.runtime.win-x64';
  const path = Object.keys(assets.packageFolders).map(root => join(root, packageName, version)).find(existsSync);
  if (!path) throw new Error(`Could not find the runtime package ${packageName}`);
  for (const file of readdirSync(path).filter(file => /^(license|thirdparty|third-party-notices)(\.txt)?$/i.test(file))) {
    copyFileSync(join(path, file), join(app, 'notices', `${name}-${file}.txt`));
  }
}
JS
if [[ -n ${TAAL_WEBVIEW_BOOTSTRAPPER:-} ]]; then
  cp "$TAAL_WEBVIEW_BOOTSTRAPPER" "$app/MicrosoftEdgeWebview2Setup.exe"
else
  curl -fLsS --proto '=https' --proto-redir '=https' --retry 3 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -o "$app/MicrosoftEdgeWebview2Setup.exe"
fi

setup="$work/Svara-Windows-Setup.exe"
"${TAAL_MAKENSIS:-makensis}" -V2 -DOUTPUT="$setup" -DPAYLOAD="$app" -DVERSION="$version" \
  -DAPP_ICON="$work/Svara.ico" desktop/windows/setup.nsi
python3 test/windows-package.py "$app" "$setup"
release_dir=${TAAL_RELEASE_DIR:-release}
mkdir -p "$release_dir"
mv "$setup" "$release_dir/Svara-Windows-Setup.exe"
du -h "$release_dir/Svara-Windows-Setup.exe"
