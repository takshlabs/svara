#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
package=${1:-release/Svara-Mac.dmg}
[[ -s $package ]] || { echo "Missing Mac package: $package" >&2; exit 1; }
export TMPDIR="${TAAL_SCRATCH:-${TMPDIR:-/tmp}}"
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/trial-test.XXXXXXXX")
mount="$work/image"
mounted=false
cleanup() {
  if $mounted; then
    /usr/bin/hdiutil detach "$mount" >/dev/null || return
  fi
  /bin/rm -rf "$work"
}
trap cleanup EXIT
install="$work/Applications"
mkdir "$install"
app="$install/Svara Pilot.app"
case "$package" in
  *.dmg)
    mkdir "$mount"
    hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$package"
    mounted=true
    [[ $(readlink "$mount/Applications") == /Applications ]]
    for item in "$mount"/*; do
      case "${item##*/}" in
        Applications|'Svara Pilot.app') ;;
        *) echo "Unexpected item in disk image: $item" >&2; exit 1 ;;
      esac
    done
    [[ -d "$mount/Svara Pilot.app" && ! -L "$mount/Svara Pilot.app" ]]
    ditto "$mount/Svara Pilot.app" "$app"
    hdiutil detach "$mount"
    mounted=false
    ;;
  *.zip)
    unzip -Z1 "$package" | awk '$0 !~ /^Svara Pilot\.app\// || /(^|\/)\.\.(\/|$)/ {print "Unexpected archive entry:", $0; bad=1} END {exit bad}'
    ditto -x -k "$package" "$install"
    ;;
  *) echo "Expected a DMG or ZIP: $package" >&2; exit 1 ;;
esac
unexpected=$(find "$app" \( -name '*.sqlite*' -o -name '.env*' -o -name '.DS_Store' -o -name '*.pem' -o -name '*.key' \) -print)
[[ -z $unexpected ]] || { echo "Unexpected bundle entry: $unexpected" >&2; exit 1; }
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
[[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == com.takshlabs.svara.pilot ]]
codesign --verify --deep --strict "$app"
signing=$(codesign -dv "$app" 2>&1)
if [[ $signing == *Signature=adhoc* ]]; then
  echo 'Ad hoc QA build.'
else
  [[ $signing == *'Authority=Developer ID Application:'* ]]
  if [[ $package == *.dmg ]]; then
    codesign --verify "$package"
    xcrun stapler validate "$package"
    spctl --assess --type open --context context:primary-signature "$package"
  else
    xcrun stapler validate "$app"
    spctl --assess --type execute "$app"
  fi
fi
for file in "$bin"/*; do
  [[ -x $file && $(lipo -archs "$file") == arm64 ]]
  codesign --verify --strict "$file"
  otool -L "$file" | awk 'NR>1 && $1 !~ /^(\/usr\/lib\/|\/System\/Library\/)/ {print; bad=1} END {exit bad}'
done
for notice in node-LICENSE.txt FFmpeg-LGPL.txt FFmpeg-build.txt ffmpeg-9.0.2.tar.xz; do
  [[ -s "$res/Notices/$notice" ]] || { echo "Missing notice: $notice" >&2; exit 1; }
done
[[ -s "$res/dist/index.html" && -s "$res/server/main.mjs" && -s "$res/server/analyze.mjs" && -s "$res/server/parse-library.mjs" && -s "$res/server/learn.mjs" ]]
expected="Native WebKit loaded trial invite"
if [[ -n ${SVARA_CLOUD_URL:-} ]]; then
  [[ -s "$res/dist/app.js" ]]
  expected="Native WebKit loaded account sign-in"
else
  [[ ! -e "$res/dist/app.js" ]]
fi
if [[ -f "$res/ml/yamnet.onnx" ]]; then
  (cd "$res/ml" && "$bin/node" -e 'require("onnxruntime-node")')
fi
export PATH="$bin"
node -e 'require("node:sqlite");require("node:fs").writeFileSync(process.argv[1],Buffer.alloc(96000))' "$work/audio.raw"
ffmpeg -v error -f s16le -ar 48000 -i "$work/audio.raw" -c:a aac "$work/audio.m4a"
[[ $(ffprobe -v error -show_entries stream=codec_name -of csv=p=0 "$work/audio.m4a") == aac ]]
ffmpeg -v error -i "$work/audio.m4a" -af ebur128=peak=true -f f32le pipe:1 > "$work/result.raw"
[[ -s "$work/result.raw" ]]
PATH=/usr/bin:/bin
TAAL_HOME="$work/forbidden" NODE_OPTIONS=--invalid-trial-option "$bin/Svara" --smoke-test | grep "$expected"
[[ ! -e "$work/forbidden" ]]
if [[ -n ${SVARA_MAC_PILOT_QA:-} ]]; then
  # Exercise the shipping resources and native code with the fixture driver enabled only in this copy.
  swiftc -module-cache-path "$TMPDIR/taal-swift" -target arm64-apple-macosx14.0 \
    -D TAAL_TRIAL -D TAAL_MAC_QA -O desktop/main.swift desktop/audio/MacTransport.swift desktop/audio/MacPCMSource.swift -o "$work/Svara-QA"
  mv "$work/Svara-QA" "$bin/Svara"
  codesign --force --sign - "$app"
  "$bin/Svara" --smoke-test --studio-smoke "$SVARA_MAC_PILOT_QA"
fi
echo 'Trial bundle verified.'
