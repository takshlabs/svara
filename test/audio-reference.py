#!/usr/bin/env python3
"""Local, dev-only comparison; no audio or metadata is sent anywhere."""

import argparse
import ctypes as c
import json
import math
from pathlib import Path
import sqlite3
from statistics import median
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter

from essentia import standard as es
import librosa
import numpy as np
import pyloudnorm
from scipy import signal
from scipy.io import wavfile


ROOT = Path(__file__).resolve().parents[1]
FORMATS = "aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf"


def local(path, module):
    # Dynamic import supports comparing a prior packaged build on the same files.
    js = """
const { analyze } = await import(process.argv[1]);
const t = await analyze({path: process.argv[2]});
console.log(JSON.stringify({profile:t.audioProfile, bpm:t.detectedBpm, key:t.detectedKey}));
"""
    started = perf_counter()
    out = subprocess.check_output(
        ["node", "--input-type=module", "-e", js, module.resolve().as_uri(), str(path)],
        cwd=ROOT,
    )
    return json.loads(out), perf_counter() - started


def decode(path, rate=None):
    args = ["-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-i", str(path)]
    probe = subprocess.check_output([
        "ffprobe", "-v", "error", *args, "-select_streams", "a:0",
        "-show_entries", "stream=sample_rate,channels", "-of", "json",
    ])
    stream = json.loads(probe)["streams"][0]
    rate = rate or int(stream["sample_rate"])
    buf = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", *args, "-map", "0:a:0",
        "-ar", str(rate), "-f", "f32le", "pipe:1",
    ])
    return np.frombuffer(buf, dtype="<f4").reshape(-1, stream["channels"]), rate


def loudness_functions(path):
    lib = c.CDLL(str(path))
    lib.ebur128_init.argtypes = [c.c_uint, c.c_ulong, c.c_int]
    lib.ebur128_init.restype = c.c_void_p
    lib.ebur128_destroy.argtypes = [c.POINTER(c.c_void_p)]
    lib.ebur128_destroy.restype = None
    lib.ebur128_add_frames_float.argtypes = [c.c_void_p, c.POINTER(c.c_float), c.c_size_t]
    lib.ebur128_true_peak.argtypes = [c.c_void_p, c.c_uint, c.POINTER(c.c_double)]
    lib.ebur128_loudness_global.argtypes = [c.c_void_p, c.POINTER(c.c_double)]
    lib.ebur128_loudness_range.argtypes = [c.c_void_p, c.POINTER(c.c_double)]
    return lib


def loudness_reference(lib, y, sr):
    channels = y.shape[1]
    # libebur128 v1.2.6 enum flags: I, LRA, TRUE_PEAK and their dependencies.
    state = c.c_void_p(lib.ebur128_init(channels, sr, 0x3F))
    assert state.value, "libebur128 init failed"
    value = c.c_double()
    def check(code):
        if code != 0:
            raise RuntimeError(f"libebur128 failed ({code})")

    try:
        check(lib.ebur128_add_frames_float(state, y.ctypes.data_as(c.POINTER(c.c_float)), len(y)))
        check(lib.ebur128_loudness_global(state, c.byref(value)))
        integrated = value.value
        check(lib.ebur128_loudness_range(state, c.byref(value)))
        dynamic_range = value.value
        peaks = []
        for ch in range(channels):
            check(lib.ebur128_true_peak(state, ch, c.byref(value)))
            peaks.append(value.value)
        return integrated, dynamic_range, 20 * math.log10(max(peaks))
    finally:
        lib.ebur128_destroy(c.byref(state))


def spectral_reference(y, sr):
    freq, channels = signal.welch(
        y, sr, window="hann", nperseg=4096, noverlap=2048, detrend=False, axis=0,
    )
    keep = (freq >= 20) & (freq < min(sr / 2, 20000))
    power = channels.sum(axis=1)[keep]
    freq = freq[keep]
    share = lambda mask: float(100 * power[mask].sum() / power.sum())
    return [
        share(freq < 250), share((freq >= 250) & (freq < 2000)), share(freq >= 2000),
        float(np.dot(freq, power) / power.sum()),
    ]


def fixtures(directory):
    sr = 48000
    t = np.arange(sr * 16) / sr
    mono = lambda hz: np.sin(2 * np.pi * hz * t)
    steps = np.where(t < 8, .06, .6) * mono(997)
    phase = .5 * mono(1000)
    beat = t % (60 / 123)
    groove = .42 * np.exp(-beat * 30) * np.sin(2 * np.pi * 65 * beat)
    groove += .13 * (mono(220) + mono(261.6256) + mono(329.6276))
    treble = .8 * np.sin(2 * np.pi * 12000 * t + np.pi / 4)
    fade = np.clip(np.minimum(t, t[-1] - t) / .05, 0, 1)
    for name, y in {
        "opposite-polarity": np.column_stack((phase, -phase)),
        "split-bands": np.column_stack((.5 * mono(100), .25 * mono(14000))),
        "dynamics-step": steps,
        "intersample-peak": treble * fade,
        "hard-cut-intersample-peak": treble,
        "known-tempo-key": groove,
    }.items():
        path = directory / (name + ".wav")
        wavfile.write(path, sr, y.astype(np.float32))
        yield name, path


def library_sample(db, count):
    with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as conn:
        paths = [Path(p) for p, in conn.execute("SELECT path FROM tracks WHERE path IS NOT NULL ORDER BY rowid") if Path(p).is_file()]
    if not paths:
        return []
    if count <= 0:
        return []
    formats = {path.suffix.lower(): path for path in reversed(paths)}
    picks = list(formats.values()) + [paths[int(i)] for i in np.linspace(0, len(paths) - 1, min(len(paths), count), dtype=int)]
    return list(dict.fromkeys(picks))[:count]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--ebur-lib", type=Path, required=True)
    p.add_argument("--library", type=Path, help="optional read-only Taalsamhit SQLite library")
    p.add_argument("--samples", type=int, default=12)
    p.add_argument("--baseline", type=Path, help="optional prior server/analyze.mjs, for wall time")
    args = p.parse_args()
    lib = loudness_functions(args.ebur_lib)
    major = "B F# Db Ab Eb Bb F C G D A E".split()
    minor = "Ab Eb Bb F C G D A E B F# C#".split()
    enharmonic = {"C#": "Db", "D#": "Eb", "G#": "Ab", "A#": "Bb", "Db": "C#", "Gb": "F#", "F#": "Gb"}
    rows = []
    with TemporaryDirectory(prefix="taal-reference-") as tmp:
        paths = list(fixtures(Path(tmp)))
        if args.library:
            paths += [(f"library-{i + 1}{p.suffix.lower()}", p) for i, p in enumerate(library_sample(args.library, args.samples))]
        for name, path in paths:
            a, seconds = local(path, ROOT / "server/analyze.mjs")
            old = local(path, args.baseline)[1] if args.baseline else None
            audio, rate = decode(path)
            b = loudness_reference(lib, audio, rate)
            py_lufs = pyloudnorm.Meter(rate).integrated_loudness(audio) if audio.shape[1] <= 2 else None
            sample_peak = 20 * math.log10(float(np.max(np.abs(audio))))
            spec = a["profile"]["spectrum"]
            assert spec, f"{name}: no spectrum"
            spect_audio, spect_rate = decode(path, 48000) if rate > 48000 else (audio, rate)
            spec_ref = spectral_reference(spect_audio, spect_rate)
            mond = audio.mean(axis=1, dtype=np.float32)
            bpm_es = bpm_lib = None
            key_es = ""
            if name == "known-tempo-key" or name.startswith("library-"):
                tempo_signal = librosa.resample(mond, orig_sr=rate, target_sr=22050)
                bpm_lib = float(np.asarray(librosa.beat.beat_track(y=tempo_signal, sr=22050)[0]).flat[0])
                mono44 = librosa.resample(mond, orig_sr=rate, target_sr=44100)
                bpm_es = float(es.RhythmExtractor2013(method="multifeature")(mono44)[0])
                key, scale, _ = es.KeyExtractor(profileType="edma")(mono44)
                notes = minor if scale == "minor" else major
                if key not in notes:
                    key = enharmonic.get(key, key)
                if key in notes:
                    key_es = str(notes.index(key) + 1) + ("A" if scale == "minor" else "B")
            profile = a["profile"]
            row = {
                "id": name, "seconds": round(seconds, 3), "prior_seconds": round(old, 3) if old else None,
                "lufs_delta_libebur128": round(profile["integratedLufs"] - b[0], 3),
                "lufs_delta_pyloudnorm": round(profile["integratedLufs"] - py_lufs, 3) if py_lufs is not None else None,
                "lra_delta_libebur128": round(profile["loudnessRangeLu"] - b[1], 3),
                "true_peak_delta_libebur128": round(profile["truePeakDbtp"] - b[2], 3),
                "peak_above_sample": round(profile["truePeakDbtp"] - sample_peak, 3),
                "max_band_delta_points": round(max(abs(spec[k] - v) for k, v in zip(["low", "mid", "high"], spec_ref)), 4),
                "centroid_delta_hz": round(spec["centroidHz"] - spec_ref[3], 3),
                "bpm": a["bpm"], "librosa_bpm": round(bpm_lib, 2) if bpm_lib is not None else None,
                "essentia_bpm": round(bpm_es, 2) if bpm_es is not None else None,
                "key": a["key"], "essentia_key": key_es,
            }
            print(json.dumps(row), flush=True)
            rows.append(row)
    assert max(r["max_band_delta_points"] for r in rows) <= 0.06
    assert max(abs(r["centroid_delta_hz"]) for r in rows) <= 0.51
    assert max(abs(r["lufs_delta_libebur128"]) for r in rows) <= 0.2
    # A hard cut adds broad-band energy and filter-dependent transients at the
    # file edges. Report this discriminator separately from steady-state peaks.
    steady = [r for r in rows if r["id"] != "hard-cut-intersample-peak"]
    assert max(abs(r["true_peak_delta_libebur128"]) for r in steady) <= 0.5
    assert abs(next(r for r in rows if r["id"] == "dynamics-step")["lra_delta_libebur128"]) <= 0.2
    assert next(r for r in rows if r["id"] == "intersample-peak")["peak_above_sample"] > 1
    real = [r for r in rows if r["id"].startswith("library-")]
    if real:
        summary = {
            "tracks": len(real), "median_seconds": median(r["seconds"] for r in real),
            "prior_median_seconds": median(r["prior_seconds"] for r in real) if args.baseline else None,
            "max_absolute_deltas": {k: max(abs(r[k]) for r in real if r[k] is not None) for k in (
                "lufs_delta_libebur128", "lufs_delta_pyloudnorm", "lra_delta_libebur128",
                "true_peak_delta_libebur128", "max_band_delta_points", "centroid_delta_hz",
            )},
        }
        for ref in ("librosa_bpm", "essentia_bpm"):
            eligible = [r for r in real if r["bpm"] and r[ref]]
            def count(factors):
                return sum(any(abs(r["bpm"] - r[ref] * f) <= 2 for f in factors) for r in eligible)
            summary[ref] = {"eligible": len(eligible), "within_2_bpm": count([1]), "incl_half_double": count([1, .5, 2])}
        known_keys = [r for r in real if r["key"] and r["essentia_key"]]
        summary["essentia_key"] = {"eligible": len(known_keys), "exact": sum(r["key"] == r["essentia_key"] for r in known_keys)}
        print(json.dumps({"library_summary": summary}))


if __name__ == "__main__":
    main()
