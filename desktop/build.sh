set -euo pipefail
name="Srāva"
identifier="com.takshlabs.svara"
if [[ "${1:-}" == "--dev-shell" ]]; then
  name="Srāva Dev"
  identifier="com.takshlabs.svara.dev"
fi
urltypes=
if [[ "$identifier" == "com.takshlabs.svara" ]]; then
  urltypes='<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>com.takshlabs.svara.billing</string><key>CFBundleURLSchemes</key><array><string>srava</string></array></dict></array>'
fi
bundle="$name.app"
app="$bundle/Contents"
res="$app/Resources"
mkdir -p "$app/MacOS" "$res/src" "$res/node_modules/@xmldom" "$res/node_modules/@napi-rs"
cp -R dist server "$res/"
node desktop/public-config.mjs "$res"
cp src/*.mjs "$res/src/"
cp -R node_modules/@xmldom/xmldom "$res/node_modules/@xmldom/"
cp -R node_modules/fft.js "$res/node_modules/"
arch=$(node -p process.arch)
cp -R node_modules/@napi-rs/keyring "node_modules/@napi-rs/keyring-darwin-$arch" "$res/node_modules/@napi-rs/"
bash ml/package.sh "$res/ml"
version=$(node -p 'require("./package.json").version')
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIconFile</key><string>Svara.icns</string>
<key>CFBundleExecutable</key><string>Svara</string>
<key>CFBundleIdentifier</key><string>$identifier</string>
<key>CFBundleName</key><string>$name</string>
<key>CFBundleDisplayName</key><string>$name</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version%%-*}</string>
<key>CFBundleVersion</key><string>${version%%-*}</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
$urltypes
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
cp desktop/brand/Srava.icns "$res/Svara.icns"
swiftc -module-cache-path "${TMPDIR:-/tmp}/svara-swift" -target "$(uname -m)-apple-macosx14.0" -O desktop/main.swift desktop/audio/MacTransport.swift desktop/audio/MacPCMSource.swift -o "$app/MacOS/Svara"
codesign --force --sign - "$bundle"
du -sh "$bundle"
