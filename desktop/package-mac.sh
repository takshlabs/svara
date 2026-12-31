#!/bin/bash
# Package the standard Apple Silicon app after npm run mac.
set -euo pipefail
cd "$(dirname "$0")/.."

app=Srāva.app
version=$(node -p 'require("./package.json").version')
release_dir=${TAAL_RELEASE_DIR:-release}
identity=${MACOS_SIGNING_IDENTITY:-}
certificate=${MACOS_CERTIFICATE_BASE64:-}
certificate_password=${MACOS_CERTIFICATE_PASSWORD:-}
notary_key=${MACOS_NOTARY_KEY_BASE64:-}
notary_key_id=${MACOS_NOTARY_KEY_ID:-}
notary_issuer=${MACOS_NOTARY_ISSUER_ID:-}

if [[ -n "$identity$certificate$certificate_password" ]]; then
  : "${certificate:?Set MACOS_CERTIFICATE_BASE64}"
  : "${certificate_password:?Set MACOS_CERTIFICATE_PASSWORD}"
  [[ $identity == 'Developer ID Application:'* ]] || {
    echo 'Set MACOS_SIGNING_IDENTITY to a Developer ID Application identity.' >&2
    exit 1
  }
fi
if [[ -n "$notary_key$notary_key_id$notary_issuer" ]]; then
  : "${notary_key:?Set MACOS_NOTARY_KEY_BASE64}"
  : "${notary_key_id:?Set MACOS_NOTARY_KEY_ID}"
  : "${notary_issuer:?Set MACOS_NOTARY_ISSUER_ID}"
  : "${identity:?Configure Developer ID signing before notarization}"
fi

[[ $(lipo -archs "$app/Contents/MacOS/Svara") == arm64 ]]
[[ $(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist") == "${version%%-*}" ]]
umask 077
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/srava-mac.XXXXXXXX")
keychain="$work/signing.keychain-db"
cleanup() {
  if [[ -f $keychain ]]; then
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

if [[ -n $identity ]]; then
  cert="$work/signing.p12"
  password=$(openssl rand -hex 32)
  printf '%s' "$certificate" | base64 --decode > "$cert"
  security create-keychain -p "$password" "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$cert" -k "$keychain" -P "$certificate_password" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" >/dev/null
  find "$app/Contents" -type f \( -name '*.node' -o -name '*.dylib' \) \
    -exec codesign --force --timestamp --keychain "$keychain" --sign "$identity" {} +
  codesign --force --timestamp --options runtime --keychain "$keychain" --sign "$identity" "$app"
else
  echo 'The Mac app has an ad hoc signature.'
fi
codesign --verify --deep --strict "$app"

name="Srava-$version-macOS-Apple-Silicon.dmg"
image="$work/$name"
mkdir "$work/image"
ditto "$app" "$work/image/$app"
ln -s /Applications "$work/image/Applications"
hdiutil create -srcfolder "$work/image" -volname "Srāva $version" -fs HFS+ -format UDZO "$image"
if [[ -n $identity ]]; then
  codesign --force --timestamp --keychain "$keychain" --sign "$identity" "$image"
  codesign --verify "$image"
fi
if [[ -n $notary_key ]]; then
  key="$work/notary.p8"
  printf '%s' "$notary_key" | base64 --decode > "$key"
  if ! xcrun notarytool submit "$image" --key "$key" --key-id "$notary_key_id" \
    --issuer "$notary_issuer" --wait --timeout 12m --output-format json > "$work/notary.json" ||
    [[ $(plutil -extract status raw "$work/notary.json") != Accepted ]]; then
    echo 'Apple did not accept the disk image for notarization.' >&2
    plutil -extract id raw "$work/notary.json" >&2 || true
    exit 1
  fi
  xcrun stapler staple "$image"
  xcrun stapler validate "$image"
  spctl --assess --type open --context context:primary-signature "$image"
else
  echo 'This disk image is for internal testing until Apple notarizes it.'
fi
hdiutil verify "$image"
mkdir -p "$release_dir"
mv "$image" "$release_dir/$name"
