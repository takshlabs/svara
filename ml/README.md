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

## Sound vectors for the Learned rules

`clap.mjs` gives each track a 512-number sound vector with the audio encoder of [LAION CLAP](https://huggingface.co/laion/clap-htsat-unfused/tree/8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a) (`laion/clap-htsat-unfused`), the model Setgraph uses. The Learned next-track rules use it to compare how tracks sound. Like YAMNet it is optional: without `clap-audio.onnx` or ONNX Runtime, Learned uses key and tempo only.

- Each track supplies three 10-second excerpts centred 25%, 50% and 75% through it (one excerpt for tracks up to 10 seconds, repeated to fill it). The file is decoded from the start to the last excerpt, at 48 kHz. WAV, AIFF and FLAC channels are averaged; other formats use FFmpeg's mono downmix. Both match Setgraph, so vectors agree with Setgraph's own.
- `clap.mjs` computes CLAP's log-mel input (1024-point STFT every 480 samples, 64 Slaney mel bands from 50 Hz to 14 kHz) and runs the encoder on the CPU. The track's vector is the mean of the three excerpt vectors. It takes about 0.6 seconds a track.
- Each track stores its vector as 512 bytes. Svara sends vectors to the page only when Learned needs them.
- Checked against Setgraph's vectors for 20 tracks (MP3, WAV, FLAC, AIFF and a 1-second WAV): cosine 0.996 or more, mean 0.9994; WAV, FLAC and AIFF agree to 1.0000.

Make the 117 MB model file with `ml/export-clap.py` (needs PyTorch and transformers), then run `node --test test/sound.test.mjs`. The file is not in the repository: it is too large for GitHub. `clap.mjs` checks its SHA-256 before loading it.

## Attribution

LAION provides CLAP (`laion/clap-htsat-unfused`) under Apache 2.0. Google LLC provides YAMNet under Apache 2.0. See LICENSE.yamnet. The [Google AudioSet ontology](https://research.google.com/audioset/ontology/) is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The included CSV is the model's class map. Svara selects and abbreviates some display names. Microsoft provides [ONNX Runtime](https://github.com/microsoft/onnxruntime/tree/v1.31.1) under the MIT license. See LICENSE.onnxruntime and ThirdPartyNotices.txt.
