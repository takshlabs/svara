# Native PCM frame proof

Native audio verification for Srāva 0.8.5. The isolated proof established the expected native frame and Core Audio output before the deck was connected. The app test now exercises that connection through the waveform and transport controls.

## What the proof checks

1. Import all three tracks from the Alix Perez folder into a temporary library. Decode Cape Reinga from the start of its FLAC into canonical stereo Float32 PCM. Count the complete decoded frames.
2. Select **1:28.3**. At 44,100 Hz this is zero-based frame **3,894,030**. A separate FFmpeg decode trims by decoded frame index to supply the expected samples.
3. Render a 320 ms window through `AVAudioEngine` and the prepared `AVAudioSourceNode`. Compare the samples outside the 4 ms edge ramps bit for bit. Check both ramps and the surrounding silence.
4. Play the same window through the selected Mac output unit. Use a private Core Audio tap on the proof process only. Compare the captured stereo samples with the independently decoded reference resampled to the tap rate. Require correlation greater than 0.995 in both channels and an alignment error under 2 ms. [Core Audio process taps](https://developer.apple.com/documentation/coreaudio/capturing-system-audio-with-core-audio-taps)
5. Reject a native render shifted one source frame early and an output reference shifted 10 ms early.

## Result

The decoded track contained **15,422,400 frames**. **13,760 frames** outside the ramps matched bit for bit. Two runs with fresh imports gave **0.99859** stereo correlation and **0.0208 ms** absolute alignment error on the **48,000 Hz MacBook Pro Speakers** route. That is one output sample. The 10 ms early reference still correlated at **0.99812**, but its **9.9375 ms** alignment error failed the timing check.

The digital alignment check compares the signal at the Core Audio endpoint. A microphone or physical loopback is needed to measure speaker or Bluetooth delay. The proof covers one selected window. It is the frame check for the candidate engine before the deck calls it.

## Mac transport switch

Native playback is the default on macOS 15 or later in the standard Mac build. Build with `npm run mac`, then launch from this checkout. For a manual test, point `TAAL_HOME` to a temporary library with all three Alix Perez tracks imported.

```sh
TAAL_HOME="/path/to/temporary/library" "./Srāva.app/Contents/MacOS/Svara"
```

Quit the app and launch with `SVARA_MAC_AUDIO=web` to use WebKit for the full session. The app also switches to WebKit for the rest of the session if native audio cannot prepare a file or start output. Playback resumes at the current position when the track was playing. The app uses WebKit on macOS 14 and in the trial build.

The Mac host requests PCM by track ID from its own local library service. The service checks playback access and decodes the first audio stream from the start. Native playback loads one mono or stereo track at a time, up to 256 MiB of decoded PCM. The audio device stays open through play, pause, and seek on the prepared track. Playback uses a 4 ms cosine ramp for each side of a seek. If more seek requests arrive during the release ramp, the engine applies the latest request. The deck uses the render clock and Core Audio's reported output latency to project the playhead.

The moving waveform and the overview both use peaks measured from the same PCM file that the Mac transport plays. Each column covers a fixed number of source frames, with a shorter last column when necessary. At 44,100 Hz, each full column contains 294 frames. The duration, overview cursor, and both seek handlers use the decoded frame count and sample rate. A seek selects an individual frame. The WebKit path uses its existing waveform data.

Measuring cold preparation time and physical output delay across devices remains separate work. Tracks over the PCM limit use WebKit playback.

## App test on Mac

Run `npm run test:mac-transport` to build the app and test both switch settings. Each setting uses a fresh temporary library with all three real Alix Perez tracks. The native test checks every Cape Reinga peak column against an independent PCM decode. It adds 17 seconds to the duration stored in the test library, then selects frame 3,894,030 at 1:28.3 from each waveform. It records the app's own Core Audio output, checks both stereo channels against the independently decoded PCM, and rejects a reference that starts 10 ms early. It also checks playback across a live buildup-to-drop seek, pause, resume, rapid seeks, and track switches. An interrupted-output test checks that the app resumes at the current position with WebKit. A separate launch with the rollback switch checks the ALAC path and the deck controls.

On the 48,000 Hz eqMac output, the integrated deck capture matched the expected start within **0.48 ms**. The reference 10 ms early measured **10.40 ms** from the selected start and failed the 2 ms check. The live seek captured both the buildup and the drop, in that order, with minimum stereo correlations of **0.99946** and **0.99979**. The WebKit rollback, Chromium waveform test, and WebKit waveform test passed.

## Run the isolated proof

Run `npm run test:mac-native-frame` from this checkout. If macOS asks for system audio recording permission, grant it to the proof tool. The test deletes its temporary library, PCM cache, and capture files after the run.

The candidate source is in [NativePCMWindow.swift](../desktop/audio/NativePCMWindow.swift). The test entry point is in [mac-native-frame.mjs](../test/mac-native-frame.mjs).
