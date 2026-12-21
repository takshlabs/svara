#!/bin/bash
# Apple Silicon, macOS 14+, Xcode command line tools and standalone Node.js.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -sm) == 'Darwin arm64' && $(node -p process.arch) == arm64 ]] || { echo 'Build with ARM64 Node on Apple Silicon.' >&2; exit 1; }
export TMPDIR="${TAAL_SCRATCH:-${TMPDIR:-/tmp}}"
[[ $TMPDIR == /* ]] || { echo 'TAAL_SCRATCH must be absolute.' >&2; exit 1; }
mkdir -p "$TMPDIR"
work=$(mktemp -d "$TMPDIR/trial-mac.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
payload="$work/image"
app="$payload/Svara Pilot.app"
release_dir=${TAAL_RELEASE_DIR:-release}
identity=${MAC_SIGN_IDENTITY:--}
notary_profile=${MAC_NOTARY_PROFILE:-}
if [[ $identity != - || -n $notary_profile ]]; then
  [[ $identity == 'Developer ID Application:'* && -n $notary_profile ]] || {
    echo 'Set a Developer ID Application identity and a notarization profile together.' >&2
    exit 1
  }
fi
sign() {
  if [[ $identity == - ]]; then
    codesign --force --sign - "$@"
  else
    codesign --force --sign "$identity" --options runtime --timestamp "$@"
  fi
}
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
<key>CFBundleIconFile</key><string>Svara.icns</string>
<key>CFBundleExecutable</key><string>Svara</string>
<key>CFBundleIdentifier</key><string>com.takshlabs.svara.pilot</string>
<key>CFBundleName</key><string>Svara Pilot</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version%%-*}</string>
<key>CFBundleVersion</key><string>${version%%-*}</string>
<key>SvaraRelease</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
iconset="$work/Svara.iconset"
mkdir "$iconset"
swift -module-cache-path "$TMPDIR/taal-swift" desktop/icon.swift "$iconset"
iconutil --convert icns "$iconset" -o "$res/Svara.icns"
swiftc -module-cache-path "$TMPDIR/taal-swift" -target arm64-apple-macosx14.0 -D TAAL_TRIAL -O desktop/main.swift -o "$bin/Svara"
# Sign nested code first. Node uses JIT to run the library service.
if [[ $identity != - ]]; then
  cat > "$work/node-entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>com.apple.security.cs.allow-jit</key><true/>
</dict></plist>
PLIST
  sign --entitlements "$work/node-entitlements.plist" "$bin/node"
else
  sign "$bin/node"
fi
for tool in "$bin/ffmpeg" "$bin/ffprobe"; do
  sign "$tool"
done
while IFS= read -r -d '' tool; do
  sign "$tool"
done < <(find "$res" -type f \( -name '*.node' -o -name '*.dylib' \) -print0)
sign "$app"
ln -s /Applications "$payload/Applications"
image="$work/Svara-Mac.dmg"
hdiutil create -srcfolder "$payload" -volname "Svara Pilot" -fs HFS+ -format UDZO "$image"
if [[ -n $notary_profile ]]; then
  codesign --sign "$identity" --timestamp --identifier com.takshlabs.svara.pilot.image "$image"
  xcrun notarytool submit "$image" --keychain-profile "$notary_profile" --wait --output-format json > "$work/notary.json"
  [[ $(plutil -extract status raw "$work/notary.json") == Accepted ]] || {
    cat "$work/notary.json" >&2
    exit 1
  }
  xcrun stapler staple "$image"
fi
bash test/trial-mac.sh "$image"
mkdir -p "$release_dir"
mv -f "$image" "$release_dir/Svara-Mac.dmg"
du -h "$release_dir/Svara-Mac.dmg"
