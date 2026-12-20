# Open-source audio analysis cross-check

## What ships

- **Loudness:** keep [FFmpeg `ebur128`](https://ffmpeg.org/ffmpeg-filters.html#ebur128) for integrated loudness, loudness range (LRA), and true peak. It receives the original audio channels, not the 12 kHz mono signal used for BPM/key.
- **Spectrum:** use [fft.js 4.0.4](https://github.com/indutny/fft.js/tree/v4.0.4) (MIT, notice retained in its packaged README) for real FFTs. Following the [Welch approach documented by SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.signal.welch.html), average the power of 4096-sample Hann windows with 50% overlap. Sum powers across original channels rather than mixing their waveforms. Analyze 20 Hz to 20 kHz, limited by the source's Nyquist frequency. Sources above 48 kHz are resampled to 48 kHz for this branch. The centroid is weighted by **power**, not magnitude. This is not a calibrated loudness spectrum.
- **BPM/key:** keep the existing estimator and metadata precedence. A labeled half/double-time readout is derived from BPM in use; it is not a second detection or grid edit. [librosa](https://librosa.org/doc/latest/api/generated/librosa.beat.beat_track.html) and the [Essentia rhythm](https://essentia.upf.edu/reference/std_RhythmExtractor2013.html) and [key](https://essentia.upf.edu/reference/std_KeyExtractor.html) extractors are QA comparisons only. Essentia's library is [AGPLv3 or commercially licensed](https://essentia.upf.edu/licensing_information.html). Neither these Python libraries nor [Mixxx's GPL-licensed libKeyFinder](https://github.com/mixxxdj/libkeyfinder) are bundled. libKeyFinder was reviewed as an alternative, not benchmarked here.

Existing profiles are versioned independently of the rest of the track record. An upgrade replaces only the audio profile, not tags, beat grids, cues, saved references, or the matching inputs.

## What the run found

One Mac run on **six generated signals** and **12 local tracks** across FLAC, WAV, MP3, AIF, AIFF, and M4A, selected from a read-only library snapshot. No files or metadata were uploaded. Results below are agreements on this sample, not general accuracy or standards certification.

| Feature | Independent comparison on the 12 tracks |
| --- | --- |
| Low/mid/high power and centroid | Against SciPy: at most **0.049 percentage points** per band and **0.494 Hz** for centroid, within display rounding. Fixtures include opposite-polarity stereo and a 14 kHz tone, both cases the previous meter missed. |
| Integrated loudness | Against [libebur128 1.2.6](https://github.com/jiixyj/libebur128/tree/v1.2.6): at most **0.049 LU**; against [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm): at most **0.086 LU**. |
| Loudness range | Matched libebur128 on the stepped-level fixture. On 11 tracks the difference was at most 0.15 LU; one differed by **1.35 LU**. The two implementations use different sampling of short-term loudness. Keep FFmpeg rather than averaging the readings. |
| True peak | At most **0.257 dB** from libebur128 on the tracks. A contrived, hard-cut 12 kHz tone differed by 0.535 dB; with short fades the difference was 0.071 dB. This comparison is not a substitute for formal EBU test material. |
| BPM versus Essentia / librosa | Within 2 BPM on **4/12** and **2/12**, respectively. Allowing half/double-time yielded **12/12** and **7/12**. All three measured the synthetic 123 BPM groove within 0.05 BPM. |
| Key versus Essentia (`edma`) | **7/12** exact agreements. Both identified the synthetic A-minor fixture. The real tracks were not independently annotated, so a disagreement does not establish which engine is right. |

Median analysis time rose from about **1.42 s to 1.49 s per track** in this comparison, including Node and decoder startup. This is not a performance guarantee. The [EBU official test archive](https://tech.ebu.ch/publications/ebu_loudness_test_set) could not be downloaded in this environment (HTTP 403); the run used generated fixtures and independent code rather than claiming formal conformance. Replace BPM/key logic only after evaluation on a representative, independently labeled set, with strict and half/double-time tempo metrics reported separately.

## Reproduce on macOS

From the repo root, with Node, FFmpeg, clang, and uv installed:

```sh
work=$(mktemp -d "${TMPDIR:-/tmp}/taal-reference.XXXXXX")
curl -fLsS https://codeload.github.com/jiixyj/libebur128/tar.gz/refs/tags/v1.2.6 | tar -xz -C "$work"
clang -O2 -dynamiclib "$work/libebur128-1.2.6/ebur128/ebur128.c" -o "$work/libebur128.dylib"
uv run --no-project --python 3.12 \
  --with scipy==1.18.1 --with librosa==1.0.1 --with pyloudnorm==0.2.0 \
  --with essentia==2.1b6.dev1389 \
  python test/audio-reference.py --ebur-lib "$work/libebur128.dylib"
```

Append `--library /path/to/copied/library.sqlite --samples 12` for the local-library comparison. Optionally pass `--baseline /path/to/previous/server/analyze.mjs` to compare wall time with a previous build. The script prints only fixture names or numbered file types for library rows. Normal tests (`npm test`) and both browser runs (`npm run test:analysis-ui`, with or without `WEBKIT=1`) do not install Python packages.
