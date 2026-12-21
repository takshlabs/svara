"""Export the LAION CLAP audio encoder (laion/clap-htsat-unfused) to ONNX for ml/clap.mjs.

Input `mel`: (batch, 1, 1001, 64) log-mel frames as ml/clap.mjs makes them.
Output `embedding`: (batch, 512) audio embeddings (not yet normalised).

    pip install torch transformers onnx onnxruntime
    python ml/export-clap.py ml/clap-audio.onnx

The export is checked against PyTorch before it is written. ml/clap.mjs pins the
SHA-256 of the file it was tested with; a different PyTorch version may write
different bytes, so check the hash or update it after re-running test/sound.test.mjs.
"""
import sys

import numpy as np
import torch
from transformers import ClapModel

CHECKPOINT = "laion/clap-htsat-unfused"


class Audio(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, mel):
        is_longer = torch.zeros(mel.shape[0], 1, dtype=torch.bool)
        v = self.model.get_audio_features(input_features=mel, is_longer=is_longer)
        return getattr(v, "pooler_output", v)


def main(out: str) -> None:
    audio = Audio(ClapModel.from_pretrained(CHECKPOINT).eval()).eval()
    x = torch.randn(2, 1, 1001, 64) * 20 - 40
    with torch.inference_mode():
        ref = audio(x).numpy()
    torch.onnx.export(audio, (x,), out, input_names=["mel"], output_names=["embedding"],
                      dynamic_axes={"mel": {0: "batch"}, "embedding": {0: "batch"}},
                      opset_version=17, dynamo=False)
    import onnxruntime as ort

    got = ort.InferenceSession(out, providers=["CPUExecutionProvider"]).run(
        None, {"mel": x.numpy()})[0]
    cos = (got * ref).sum(1) / np.linalg.norm(got, axis=1) / np.linalg.norm(ref, axis=1)
    if cos.min() < 0.9999:
        raise SystemExit(f"ONNX output differs from PyTorch (cosine {cos.min():.6f})")
    print(f"Wrote {out}; matches PyTorch (cosine {cos.min():.6f}).")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "ml/clap-audio.onnx")
