#!/usr/bin/env bash
# Windows counterpart of desktop/build.sh: the Srāva app without the pilot gate.
# Run after building dist. `--dev-shell` builds Srāva Dev, as on macOS.
# Set TAAL_WINDOWS_CACHE to reuse verified downloads, TAAL_DOTNET and TAAL_MAKENSIS for tool paths,
# and TAAL_WEBVIEW_BOOTSTRAPPER to bundle a local copy of the WebView2 setup.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f dist/index.html ]] || { echo 'Need a built dist/' >&2; exit 1; }
source desktop/windows-zip.sh
name="Srāva"
key="Srava"
constants="SRAVA_APP"
if [[ "${1:-}" == "--dev-shell" ]]; then
  name="Srāva Dev"
  key="Srava Dev"
  constants="SRAVA_APP%3BSRAVA_DEV"
fi
export TMPDIR="${TAAL_SCRATCH:-${TMPDIR:-/tmp}}"
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/srava-windows.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cache=${TAAL_WINDOWS_CACHE:-$TMPDIR/taal-win}
app="$work/$key"
res="$app/resources"
mkdir -p "$cache" "$res/src" "$res/node_modules/@xmldom" "$res/node_modules/@napi-rs" "$res/bin" "$app/notices"

# The same payload as the macOS app bundle.
cp -R dist server "$res/"
node desktop/public-config.mjs "$res"
cp src/*.mjs "$res/src/"
cp -R node_modules/@xmldom/xmldom "$res/node_modules/@xmldom/"
cp -R node_modules/fft.js "$res/node_modules/"
cp -R node_modules/@napi-rs/keyring node_modules/@napi-rs/keyring-win32-x64-msvc "$res/node_modules/@napi-rs/"
bash ml/package.sh "$res/ml"

# The macOS app uses Node.js and FFmpeg from Homebrew. Windows has no equivalent, so the app
# bundles the versions the pilot and CI use. The shell falls back to PATH if they are removed.
fetch() {
  local url=$1 sha=$2 file="$cache/${1##*/}"
  if [[ ! -f "$file" ]]; then
    curl -fLsS --proto '=https' --proto-redir '=https' --retry 3 "$url" -o "$work/download.part"
    mv "$work/download.part" "$file"
  fi
  if command -v sha256sum >/dev/null; then
    printf '%s  %s\n' "$sha" "$file" | sha256sum -c -
  else
    printf '%s  %s\n' "$sha" "$file" | shasum -a 256 -c -
  fi
}
node=node-v24.24.0-win-x64
ff=ffmpeg-9.1-essentials_build
fetch "https://nodejs.org/dist/v24.24.0/$node.zip" 97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
fetch "https://github.com/GyanD/codexffmpeg/releases/download/9.1/$ff.zip" b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd
zip_member "$cache/$node.zip" "$node/node.exe" > "$res/bin/node.exe"
zip_member "$cache/$node.zip" "$node/LICENSE" > "$app/notices/Node-LICENSE.txt"
zip_member "$cache/$ff.zip" "$ff/LICENSE" > "$app/notices/FFmpeg-LICENSE.txt"
zip_member "$cache/$ff.zip" "$ff/README.txt" > "$app/notices/FFmpeg-README.txt"
for tool in ffmpeg ffprobe; do
  zip_member "$cache/$ff.zip" "$ff/bin/$tool.exe" > "$res/bin/$tool.exe"
done

version=$(node -p 'require("./package.json").version')
cp desktop/brand/Srava.ico "$work/Svara.ico"
cp -R desktop/windows "$work/src"
rm -rf "$work/src/bin" "$work/src/obj"
export DOTNET_GENERATE_ASPNET_CERTIFICATE=false
"${TAAL_DOTNET:-dotnet}" publish "$work/src/Svara.Windows.csproj" -c Release -o "$app" \
  -p:Version="${version%%-*}" -p:ApplicationIcon="$work/Svara.ico" -p:DefineConstants="$constants" \
  -p:Product="$name" -p:AssemblyTitle="$name"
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
# Windows 11 includes the WebView2 runtime. The setup lets the app install it on older systems.
if [[ -n ${TAAL_WEBVIEW_BOOTSTRAPPER:-} ]]; then
  cp "$TAAL_WEBVIEW_BOOTSTRAPPER" "$app/MicrosoftEdgeWebview2Setup.exe"
elif ! curl -fLsS --proto '=https' --proto-redir '=https' --retry 3 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' \
  -o "$app/MicrosoftEdgeWebview2Setup.exe"; then
  rm -f "$app/MicrosoftEdgeWebview2Setup.exe"
  echo 'Warning: no WebView2 setup bundled. The app needs the WebView2 runtime already installed.' >&2
fi

file="${key// /-}-Windows-Setup.exe"
# makensis on Windows expands the payload wildcard only in a native path.
native() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
"${TAAL_MAKENSIS:-makensis}" -V2 -INPUTCHARSET UTF8 -DNAME="$name" -DKEY="$key" -DOUTPUT="$(native "$work/$file")" \
  -DPAYLOAD="$(native "$app")" -DVERSION="$version" -DAPP_ICON="$(native "$work/Svara.ico")" desktop/windows/app.nsi
release_dir=${TAAL_RELEASE_DIR:-release}
mkdir -p "$release_dir"
mv "$work/$file" "$release_dir/$file"
du -h "$release_dir/$file"
