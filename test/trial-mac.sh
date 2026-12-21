#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
zip=${1:-release/Svara-Mac.zip}
[[ -s $zip ]] || { echo "Missing trial archive: $zip" >&2; exit 1; }
export TMPDIR="${TAAL_SCRATCH:-${TMPDIR:-/tmp}}"
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/trial-test.XXXXXXXX")
trap '/bin/rm -rf "$work"' EXIT
unzip -Z1 "$zip" | awk '$0 !~ /^Svara Pilot\.app\// || /(^|\/)\.\.(\/|$)|\.(sqlite|env|DS_Store|pem|key)$/ {print "Unexpected archive entry:", $0; bad=1} END {exit bad}'
ditto -x -k "$zip" "$work"
app="$work/Svara Pilot.app"
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
[[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == com.takshlabs.svara.pilot ]]
codesign --verify --deep --strict "$app"
signing=$(codesign -dv "$app" 2>&1)
if [[ $signing == *Signature=adhoc* ]]; then
  echo 'Ad hoc QA build.'
else
  [[ $signing == *'Authority=Developer ID Application:'* ]]
  xcrun stapler validate "$app"
  spctl --assess --type execute "$app"
fi
for file in "$bin"/*; do
  [[ -x $file && $(lipo -archs "$file") == arm64 ]]
  codesign --verify --strict "$file"
  otool -L "$file" | awk 'NR>1 && $1 !~ /^(\/usr\/lib\/|\/System\/Library\/)/ {print; bad=1} END {exit bad}'
done
for notice in node-LICENSE.txt FFmpeg-LGPL.txt FFmpeg-build.txt ffmpeg-9.0.2.tar.xz; do
  [[ -s "$res/Notices/$notice" ]] || { echo "Missing notice: $notice" >&2; exit 1; }
done
[[ -s "$res/dist/index.html" && -s "$res/server/main.mjs" && -s "$res/server/analyze.mjs" && ! -e "$res/dist/app.js" ]]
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
TAAL_HOME="$work/forbidden" NODE_OPTIONS=--invalid-trial-option "$bin/Svara" --smoke-test | grep 'Native WebKit loaded trial invite'
[[ ! -e "$work/forbidden" ]]
echo 'Trial bundle verified.'
