#!/bin/bash
# Apple Silicon, macOS 14+, Xcode command line tools and standalone Node.js.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -sm) == 'Darwin arm64' && $(node -p process.arch) == arm64 ]] || { echo 'Build with ARM64 Node on Apple Silicon.' >&2; exit 1; }
export TMPDIR="${TAAL_SCRATCH:-$HOME/.hermes/cache/scratch}"
[[ $TMPDIR == /* ]] || { echo 'TAAL_SCRATCH must be absolute.' >&2; exit 1; }
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/trial-mac.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
app="$work/Taalsamhit Trial.app"
contents="$app/Contents"
res="$contents/Resources"
bin="$contents/MacOS"
mkdir -p "$res" "$bin"
[[ -f desktop/stage.mjs && -s dist/index.html ]] || { echo 'Need desktop/stage.mjs and built dist/.' >&2; exit 1; }
node desktop/stage.mjs "$res"
bash desktop/trial-mac-ffmpeg.sh "$contents"
nodebin=$(node -p process.execPath)
cp "$nodebin" "$bin/node"
cp "${NODE_LICENSE:-$(dirname "$nodebin")/../LICENSE}" "$res/Notices/node-LICENSE.txt"
node --version > "$res/Notices/node-version.txt"
version=$(node -p 'require("./package.json").version')
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIconFile</key><string>Taalsamhit.icns</string>
<key>CFBundleExecutable</key><string>Taalsamhit</string>
<key>CFBundleIdentifier</key><string>com.takshlabs.taalsamhit.trial</string>
<key>CFBundleName</key><string>Taalsamhit Trial</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
iconset="$work/Taalsamhit.iconset"
mkdir "$iconset"
swift -module-cache-path "$TMPDIR/taal-swift" desktop/icon.swift "$iconset"
iconutil --convert icns "$iconset" -o "$res/Taalsamhit.icns"
swiftc -module-cache-path "$TMPDIR/taal-swift" -target arm64-apple-macosx14.0 -D TAAL_TRIAL -O desktop/main.swift -o "$bin/Taalsamhit"
# Sign nested code first, including any optional native model runtime.
for tool in "$bin/node" "$bin/ffmpeg" "$bin/ffprobe"; do
  codesign --force --sign - "$tool"
done
find "$res" -type f \( -name '*.node' -o -name '*.dylib' \) -exec codesign --force --sign - {} \;
codesign --force --sign - "$app"
zip="$work/Taalsamhit-Mac.zip"
ditto -c -k --keepParent --norsrc --noextattr "$app" "$zip"
bash test/trial-mac.sh "$zip"
mkdir -p release
mv -f "$zip" release/Taalsamhit-Mac.zip
du -h release/Taalsamhit-Mac.zip
