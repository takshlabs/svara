#!/bin/bash
# Package the host architecture only. The tagger also supports model-free builds.
set -euo pipefail
where="${1:?Set the target resources directory.}"
src="$(cd "$(dirname "$0")" && pwd)"
arch="$(node -p 'process.arch')"
mkdir -p "$where"
cp "$src/tagger.mjs" "$src/clap.mjs" "$src/README.md" "$where/"
if [[ ! -f "$src/yamnet.onnx" || ! -d "$src/node_modules/onnxruntime-node" ]]; then
  echo "No optional YAMNet model or runtime, the app will use signal analysis."
  exit 0
fi
echo "844ee869ca5426d12c6aa1876280c40099487bda74827da1ccbeeaffbe7143dd  $src/yamnet.onnx" | shasum -a 256 -c -
cp "$src/yamnet.onnx" "$src/yamnet_class_map.csv" "$src/LICENSE.onnxruntime" "$src/LICENSE.yamnet" "$src/ThirdPartyNotices.txt" "$where/"
for pkg in onnxruntime-common onnxruntime-node; do
  mkdir -p "$where/node_modules/$pkg"
  cp -R "$src/node_modules/$pkg/dist" "$src/node_modules/$pkg/package.json" "$where/node_modules/$pkg/"
done
platform="$(node -p 'process.platform')"
native="node_modules/onnxruntime-node/bin/napi-v6/$platform/$arch"
mkdir -p "$where/$native"
if [[ $platform == win32 ]]; then
  cp "$src/$native/onnxruntime_binding.node" "$src/$native/"*.dll "$where/$native/"
else
  cp "$src/$native/onnxruntime_binding.node" "$src/$native/libonnxruntime.1.dylib" "$where/$native/"
fi
