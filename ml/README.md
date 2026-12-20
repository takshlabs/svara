# Optional local audio tags

The app uses [Google YAMNet v1](https://www.kaggle.com/models/google/yamnet/TensorFlow2/yamnet/1), converted to [ONNX by myDubber](https://huggingface.co/mydubber-org/yamnet-onnx/tree/fc1697c7001385c7aead5a7411cf0474a4812a5d). It runs on the CPU with ONNX Runtime. The model and runtime are optional. Missing components disable this analysis. The inference function never attempts to download them.

## Setup from the project root

The following commands retrieve the runtime and one pinned model file. Use these steps only for a new checkout. The prepared Mac app already has these files.

```sh
npm ci --prefix ml --ignore-scripts
curl -fL --proto '=https' https://huggingface.co/mydubber-org/yamnet-onnx/resolve/fc1697c7001385c7aead5a7411cf0474a4812a5d/yamnet.onnx -o ml/yamnet.onnx
echo "844ee869ca5426d12c6aa1876280c40099487bda74827da1ccbeeaffbe7143dd  ml/yamnet.onnx" | shasum -a 256 -c -
node --test test/ml.test.mjs
```

The model file uses 16.1 MB. The Mac package copies the host runtime only. The npm installation includes binaries for other operating systems. The initialization function checks the SHA-256 value before it opens the model and disables ONNX Runtime telemetry before it loads the native module.

## Interpretation

- Each long track supplies six separate 4.335-second excerpts across its duration. Short tracks supply one continuous excerpt. FFmpeg decodes local files to 16 kHz mono PCM. Each excerpt enters the model separately to avoid windows across cuts.
- Model outputs are overlapping audio event scores. Each prediction covers about 0.96 seconds. The step is 0.48 seconds. These event scores do not give a reliable probability of the genre of a complete track.
- The app ranks selected instrument, voice, style and mood labels by their mean scores. Each category has a minimum score. There may be no suggested tags.
- Vocal activity is the mean of each window's strongest voice-related score. Possible voice sections cover only sampled windows that meet the minimum score. These include spoken samples and rapping. Unmarked intervals can also contain vocals.
- Keep imported and user-provided tags as the source of truth. Use model labels as search hints. Check ambiguous tags and possible vocal sections by ear.

## Attribution

Google LLC provides YAMNet under Apache 2.0. See LICENSE.yamnet. The [Google AudioSet ontology](https://research.google.com/audioset/ontology/) is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The included CSV is the model's class map. Taalsamhit selects and abbreviates some display names. Microsoft provides [ONNX Runtime](https://github.com/microsoft/onnxruntime/tree/v1.31.1) under the MIT license. See LICENSE.onnxruntime and ThirdPartyNotices.txt.
