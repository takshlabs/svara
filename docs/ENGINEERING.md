# Engineering assessment

**Evaluation build 0.1 · 18 December 2026**

The product goal is to help a DJ find tracks, plan transitions, and transfer a set to playback software. The [Djoid guide](https://docs.djoid.io/getting-started-guide) and [feature catalog](https://www.djoid.io/) define the comparison. They do not establish how the vendor implements its analysis. This project uses independent code. The estimates and compatibility scores have no measured equivalence to Djoid.

## Product coverage

| Reference workflow | Implementation | Remaining evidence or work |
| --- | --- | --- |
| [Import and review](https://docs.djoid.io/getting-started-guide/import-your-music-library) | In-place folder scan, local copies, path check, duplicate check, missing files, playlist selection, separate analysis queue | No watched folders, automatic relocation, or native cloud library sync. A closed app loses the current queue. |
| [Search](https://docs.djoid.io/getting-started-guide/advanced-search) | Text, mood, tempo, key, compatible keys, energy, tags, rating, genre, and danceability | No full Camelot wheel control or saved search rules. |
| [Grouping](https://docs.djoid.io/getting-started-guide/auto-group) | Groups by energy band, tempo band, mood, artist, genre, or key. Save a group as a playlist. | Saved groups are snapshots. There is no learned clustering. |
| [Graph](https://docs.djoid.io/getting-started-guide/graph-playlists) and [matching](https://docs.djoid.io/getting-started-guide/matching-tracks) | Explore the strongest ten neighbors. Change the center by selecting a node. Compare tracks on two selectable axes. | The scatter plot uses explicit features and small visual offsets. There is no learned embedding. Dense plots need a density view. |
| [Chapters](https://docs.djoid.io/getting-started-guide/chapter-builder) and [ordering](https://docs.djoid.io/getting-started-guide/magic-sort) | Named chapters, target energy, candidate ranking, energy chart, drag ordering, transition previews, sort within chapters, single-step undo | Manual arrangement still matters. The displayed duration is the sum of track lengths. It excludes overlap deductions. |
| [Cue points](https://docs.djoid.io/getting-started-guide/cue-points) | Rekordbox hot cues A–P and memory cues (slot, type, loop end and color kept), load point, pads and keys 1–8, quantize, a moving beat-gridded lane with `bar.beat` counters, grid shift and tempo edits, undo, suggested cues, and XML import and export (`src/cue-standards.mjs`, `src/beatgrid.mjs`) | No meter recognition or downbeat model: the grid comes from Rekordbox, an edit, or a steady tempo estimate. Dynamic grids allow a whole-grid shift only. No live two-way sync. |
| [Export](https://docs.djoid.io/getting-started-guide/exporting) | Ordered M3U, M3U8, Rekordbox XML, experimental Serato crate, and metadata CSV | No writes to live DJ databases. Test destination software with copies first. |
| Catalog discovery | A user action opens a Beatport search for a track. | No authenticated recommendations, catalog previews, or purchases. The [Beatport partner program](https://partnerportal.beatport.com/hc/en-us/articles/17275088682772-Beatport-Integrations-Program) requires approval. |

## Design decisions

The desktop shell uses AppKit and WebKit. It starts one Node process on a random loopback port and stops it when the app closes. The service checks the host and origin. API requests require a custom header. The app blocks external page loads. It permits the explicit Beatport link in the system browser. It has no telemetry, remote fonts, or remote analysis calls.

The loopback service assumes a trusted local account. It has no authentication against other native processes. Keep it on loopback. Before distribution, add a per-session secret for the desktop process and a more isolated media decoder. For untrusted libraries, limit XML depth and resource use. The current reader rejects entity declarations and caps individual playlist files at 128 MB.

SQLite holds one record per track and one per list. Chapters hold ordered track IDs. The service runs list changes and bulk edits in transactions. Removal also clears list references. New audio imports commit per track. This limits recovery work after interruption. The backup command uses [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html) to create a database snapshot. A new build needs a schema migration path before it changes stored records.

The service reads tags with [FFprobe](https://ffmpeg.org/ffprobe.html). Each analysis worker decodes one file at a time through FFmpeg. It streams mono 12 kHz PCM for tempo/key and separate original-channel PCM (at up to 48 kHz) for the spectrum. The spectrum holds only overlapping windows, not a full song in memory. The analyzer stores level and onset histories at 100 samples per second. See [the open-source cross-check](AUDIO-REFERENCE.md) for the EBU meter and spectrum.

The track list renders a window of rows. Waveforms load separately for the selected track. The UI still holds all metadata. Saving a list refreshes the metadata snapshot. The plot and automatic groups can create many elements. For much larger libraries, measure these paths before adding pagination, a canvas point index, or incremental updates.

## Music analysis

1. **Tempo.** The app measures level, low-frequency level, and first-difference level every 10 ms. A six-frame smoothing filter reduces false attacks from sustained notes. Positive changes give an onset function. Autocorrelation scores a period together with its multiples. The algorithm refines the candidate on a fractional grid. The main candidate range is approximately 73–200 BPM. A weak pulse can return unknown. The approach follows the concepts in the [librosa rhythm tutorial](https://librosa.org/doc/latest/auto_tutorials/01-intro/06-rhythm.html) and [Essentia beat detection discussion](https://essentia.upf.edu/tutorial_rhythm_beatdetection.html). It uses a fixed tempo. Swing, half-time, syncopation, tempo changes, and live drums can shift the answer.
2. **Key.** A Hann window and 8,192-point FFT sample the track every 1.5 seconds. Local peaks contribute to a 12-bin pitch class histogram. Correlation compares all 24 Krumhansl major and minor profiles. Low separation or insufficient pitch content can return an empty key. The key margin is the difference between the two highest correlations. The [Essentia key extractor](https://essentia.upf.edu/reference/std_KeyExtractor.html) documents tuning and profile alternatives for future comparisons. This build assumes A4 at 440 Hz. It does not track modulation.
3. **Energy and rhythm.** Energy combines RMS level, a brightness estimate, pulse strength, and tempo. Danceability combines bass energy, pulse, and the presence of a tempo. Both use a 1–10 scale. The peak and RMS readings refer to the resampled mono signal. These are unsuitable for mastering, true-peak, or integrated loudness checks.
4. **Genre and mood.** The app prefers imported genre tags. Otherwise, a small decision tree uses tempo, brightness, and bass. An asterisk identifies a genre estimate. Mood uses key mode, energy, and brightness. These rules have a strong electronic music bias. They cannot reliably distinguish subgenres. No neural network runs in this build. The [Essentia model catalog](https://essentia.upf.edu/models.html) is a candidate source for later evaluation. Check each model's license, training domain, download size, inference cost, and calibration before adoption.
5. **Cues.** The strongest onset phase anchors a 32-beat grid. The app proposes intro, build, a high-level passage, and mix-out positions. The peak estimate uses a moving window over the amplitude envelope. A loud passage can be a chorus or a sustained section. It does not establish the location of a drop. The app uses imported cues first. An existing track can receive additional cue locations from a new collection import.
6. **Metadata precedence.** A usable playlist tempo or key takes priority over a file tag. A usable tag takes priority over a calculated estimate. Manual edits persist in SQLite. Edits leave the original audio bytes unchanged. Regenerate cues explicitly after a tempo edit.

### Ranking and playback

| Score component | Weight | Rule |
| --- | ---: | --- |
| Key | 34% | Same key, relative key, neighboring fifth, then more distant keys |
| Tempo | 31% | Smallest percentage change over normal, half-time and double-time interpretations. A factor change reduces the score. |
| Energy | 20% | Exponential penalty for larger differences |
| Mood, genre, danceability | 9% | Category agreement and distance in danceability |
| Acoustic similarity | 6% | RMS, low-frequency energy and brightness differences. Sample records use the category score here. |

The [Camelot wheel guide](https://mixedinkey.com/workflows/how-to-use-the-camelot-wheel/) supports the basic key relationships. The weights, thresholds, and penalties are engineering choices. A score of 90 means a high rank under these rules. It has no calibrated probability of success.

#### Two forks: Classic and Learned

`src/rules.mjs` holds two sets of next-track rules, ported from Setgraph. **Classic** is the table above, unchanged, and stays the default. **Learned** scores `classic × match score/100 + sound × similarity + key × key score + tempo × tempo score`:

- Key: same key, one step around the Camelot wheel or the relative key score 1. A +2 boost or a one-semitone move (seven steps) scores 0.5. Anything else scores 0, and an unknown key scores 0.5.
- Tempo: the best of straight, double and half time scores 1 within 3% and falls to 0 at 8%. Triplet ratios (3:2, 2:3, 4:3, 3:4) are capped by a separate weight, which can be 0.
- Sound: similarity of two tracks' CLAP sound vectors (`ml/clap.mjs`, see `ml/README.md`), as a z-score over the library for each source track. Tracks without a vector score 0 here. Settings → Library → Find sound vectors (or `server/sound-vectors.mjs`) fills them in; learn again afterwards so the weights include sound.

The starting weights (sound 0.2, key 0.05, tempo 0.15, triplets off) are the rules Setgraph learned from one DJ's ordered playlists. On that DJ's bass music, key agreement predicted the next track about as well as chance, and tempo was the strongest signal.

Learning (`src/learn.mjs`, run from Settings → Library or `server/learn.mjs`) tunes these weights on the DJ's ordered playlists. It splits the playlists into two halves of similar size, picks the weights that do best on one half and checks them on the other, then the other way round. The score is the share of moves in the top 10 plus the share in the top 100. Svara keeps the learned weights only if, on playlists they were not tuned on, they beat Classic; it then saves the weights that do best on all playlists. With fewer than 30 moves in either half it learns nothing. The search covers 73 weight sets, or 289 once tracks have sound vectors, including Classic's own order. Each source track's match score, key score, tempo differences and sound are worked out once, so a 4,400-song library with 900 moves takes about 15 seconds. It runs in a worker thread. The run is saved as the `learnLast` setting, accepted rules as `learnedRules`, the skipped playlist names as `learnSkip` and the chosen fork as `matchFork`. Learned can be chosen in the Matches tab and in Settings once rules have been learned; until then Classic is used.

Suggestions show each song once (`src/copies.mjs`): the Matches tab, the up-next list, the Track Graph, the basket's order, the track picker's best matches and the match count under a track. The best-scoring copy stands for the song, and copies of the song being mixed from are left out. The library, searches and other sort orders still list every copy, and stored records are not changed. Two tracks are copies when any of these holds, followed through chains:

- They share a normalised artist and title (a leading "Artist - ", featuring credits, "(Original Mix)" and bracketed release tags removed) or an audio fingerprint.
- Their lengths are within two seconds, their artists share a name (or one is unknown), and their titles match once a leading track number, a trailing copy number such as "(1)" or "-1", "(Master 02)" and a site name after a bar are also removed.
- Their lengths are within two seconds, both last at least 30 seconds, and their sound vectors have a similarity of at least 0.985. If only one title names a version (remix, VIP, instrumental and so on), 0.9995 is needed. Tracks without a sound vector are matched by name alone.

For Learned, a copy whose tempo or key comes from Svara's analysis takes the value that Rekordbox, a file tag or a manual edit gave another copy.

The playlist check (`src/playlist-check.mjs`, run with `server/playlist-check.mjs`) measures either fork against the DJ's own choices. Each pair of neighbouring tracks in an ordered list is a move. It ranks the track played next among every song in the library as the next track after the one before it, with ties counted as half. It reports the share of moves in the top 10 and top 100 and the median position, with what random picks would get.

A chapter target deducts ten points per level of energy difference when ranking suggestions. The score shown for a pair excludes this preference. Smooth sorting preserves the first track. The rise and arc modes use a target curve. The arc peaks at 72% of the sequence. The greedy search penalizes immediate artist repeats. It is quadratic and has a 1,500-track UI limit. Simple field sorts remain available.

The transition player seeks to the candidate cue points and applies an equal-power crossfade. A tempo adjustment of up to 12% is available when both tempos are known. Playback uses two independent media elements. Scheduling and decoder delay can cause timing differences. Check the overlap on the actual decks before a performance.

## Format boundaries

- The [Rekordbox XML specification](https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf) defines collection identifiers, locations, and marks. This exporter writes one flat playlist, track metadata, cue marks, and the beat grid. Marks keep their Rekordbox slot (`Num` 0–15 for hot cues A–P, -1 for memory cues), type (cue, fade-in, fade-out, load, or loop with `End`), and RGB color. Cues from other apps take the free pads A–H. The grid is the edited grid, else the imported `<TEMPO>` list. Nested folders do not round-trip.
- Rekordbox discovery (`server/rekordbox-discovery.mjs`) looks for collection XML exports in Documents, Desktop, Music, Downloads, OneDrive Documents and Desktop, the Pioneer folders, and XML paths named in `rekordbox3.settings`. It reads the first 4 KB of each `.xml` file and keeps `DJ_PLAYLISTS` files not written by Svara, newest first. The page receives source tokens, not paths. After an import Svara stores the XML path, time, and size, then offers a reviewed update when Rekordbox writes the file again. It does not read the encrypted `master.db`. Set `TAAL_REKORDBOX_DISCOVERY=0` to turn discovery off.
- Traktor NML import reads common collection locations, playlist references, tempo, and cue positions. External volumes and cross-platform path conversions require manual verification. Apple Music import reads exported plist XML with local file URLs. VirtualDJ XML reads song records and common cue markers. DRM and streaming-only tracks require a playable local file.
- The Serato reader and writer use nested big-endian records with UTF-16 paths. See the [Mixxx format notes](https://github.com/mixxxdj/mixxx/wiki/Serato-Database-Format) and [Serato folder reference](https://support.serato.com/hc/en-us/articles/204022904-What-is-in-the-Serato-folder). Use one drive per exported crate. The experimental writer produces a separate file. It does not register tracks with the live Serato database.
- M3U files contain local paths. Keep the same drive and directory layout. CSV exports contain metadata for review. They do not include audio.

## Verification and release criteria

This machine ran synthetic signal, fixture, database, Chromium, WebKit, and Mac startup checks. The tests use generated signals and invented tracks. No commercial DJ installation or user music collection was used.

A synthetic run with 10,000 SQLite records took 295 ms to insert, 110 ms to read and serialize about 4 MB of metadata, and 10 ms to rank. A 1,000-track arc took 52 ms. This is one local observation. It excludes file decoding, rendering, and startup. It is insufficient for a hardware requirement or latency guarantee.

Before production release, complete these checks.

1. Build a rights-cleared reference library. Include variable tempo, sparse percussion, detuned tracks, key changes, non-Western scales, and multiple styles. Hold out entire artists from tuning. Report strict tempo error as well as octave-tolerant accuracy. Report key accuracy, abstentions, and [weighted key scores](https://mir-eval.readthedocs.io/latest/api/key.html). Use [tempo metrics](https://mir-eval.readthedocs.io/latest/api/tempo.html) to define tolerances before testing.
2. Have DJs label downbeats, phrase boundaries, and preferred transitions. Measure cue errors in beats and bars. Compare blind preference for ordered sets against tempo-only, key-only, and manual orders. Document genre-specific failures.
3. Round-trip real exports from each supported DJ program on disposable libraries. Verify order, repeated tracks, special characters, labels, cue types, time offsets, and external drives. Never overwrite a live vendor database during the test.
4. Test interrupted imports, disk exhaustion, missing drives, database recovery, and simultaneous edits. Measure peak memory during decoding, playback latency, and interaction at 10,000 and 100,000 tracks.
5. Package signed builds with tested runtime discovery and dependency licensing. Test on a clean Mac and Windows machine. Add Windows desktop packaging and accessibility checks before claiming platform parity.
