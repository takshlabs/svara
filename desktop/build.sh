set -euo pipefail
app=Taalsamhit.app/Contents
res="$app/Resources"
mkdir -p "$app/MacOS" "$res/src" "$res/node_modules/@xmldom"
cp -R dist server "$res/"
cp src/appearance.mjs src/music.mjs src/grid.mjs "$res/src/"
cp -R node_modules/@xmldom/xmldom "$res/node_modules/@xmldom/"
cp -R node_modules/fft.js "$res/node_modules/"
bash ml/package.sh "$res/ml"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIconFile</key><string>Taalsamhit.icns</string>
<key>CFBundleExecutable</key><string>Taalsamhit</string>
<key>CFBundleIdentifier</key><string>com.takshlabs.taalsamhit</string>
<key>CFBundleName</key><string>Taalsamhit</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.4.1</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
iconset="$(mktemp -d)/Taalsamhit.iconset"
mkdir -p "$iconset"
swift -module-cache-path "${TMPDIR:-/tmp}/taalsamhit-swift" desktop/icon.swift "$iconset"
iconutil --convert icns "$iconset" -o "$res/Taalsamhit.icns"
swiftc -module-cache-path "${TMPDIR:-/tmp}/taalsamhit-swift" -O desktop/main.swift -o "$app/MacOS/Taalsamhit"
codesign --force --sign - Taalsamhit.app
du -sh Taalsamhit.app
