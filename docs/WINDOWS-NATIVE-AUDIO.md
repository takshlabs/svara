# Windows native audio (design note)

Status: not started. This note gives the approach for a Windows equivalent of the macOS native transport. It does not change code.

## Problem

On macOS, the app plays tracks through `AVAudioEngine` in the host (`desktop/audio/*.swift`). The page uses the same deck controls through `src/mac-transport.mjs`. On Windows, the page plays tracks through the `<audio>` element in WebView2. The Windows app therefore does not have:

- Sample-accurate position and seek from the audio clock.
- Output that continues when WebView2 slows or stops the page.
- Recovery when the audio device changes.

## Approach

1. **Engine in the host.** Add a `WindowsTransport` class to `desktop/windows/`. Use WASAPI shared mode through NAudio (`WasapiOut` with event sync) or through a small COM wrapper. Use a float, 2-channel ring buffer, as `MacPCMSource.swift` does. Apply volume and loop in the render callback.
2. **Decoded audio from the service.** Get the track from `GET /native-pcm?id=<track>`, as `MacTransport.swift` does. The service decodes it to 32-bit float PCM and sends `X-Svara-Sample-Rate`, `X-Svara-Channels`, `X-Svara-Frames` and `X-Svara-Waveform`. The host reads this response through the same named pipe that `DesktopService.ForwardAsync` uses. Use the WASAPI mix format. If the sample rate is different, resample in the host (Media Foundation resampler or a polyphase filter).
3. **Bridge with replies.** WKWebView has `postMessage` with a reply. WebView2 does not. Add a small adapter in the page:
   - The page sends `{ type: "transport", id, command }` with `chrome.webview.postMessage`.
   - The host sends `{ type: "transport-reply", id, state }` or `{ id, error }` with `CoreWebView2.PostWebMessageAsJson`.
   - The adapter keeps a map of open request IDs, rejects a request after a timeout, and rejects all open requests on navigation.
   - The adapter gives `MacTransport` the same `bridge.postMessage(command)` interface that it uses on macOS. Rename the class to `NativeTransport` when both hosts use it.
4. **Service gates for an authenticated host.** The service allows `/native-pcm`, `/native-wave` and `/account/google/fallback` only for the macOS picker token (`macPickerToken`). Change these gates to "an authenticated desktop host":
   - macOS: the `X-Taal-Picker-Token` header, as now.
   - Windows: the `X-Taal-Desktop` token on the private pipe, which only the host knows.
   - Add `TAAL_WINDOWS_NATIVE_AUDIO=1` as the Windows equivalent of `TAAL_MAC_NATIVE_AUDIO`, and use a staging folder for either host.
5. **Selection.** Keep the `<audio>` path as the fallback. Use an environment setting such as `SVARA_WINDOWS_AUDIO=native|web`, as `SVARA_MAC_AUDIO` does on macOS. Start with `web` as the default until the QA checks pass.

## Device and lifecycle events

- Register `IMMNotificationClient`. When the default device changes, stop the stream, open the new default device and continue from the last rendered frame. This is the same as the response to `AVAudioEngineConfigurationChange`.
- Stop and release the stream when the page navigates, when the renderer fails (`ProcessFailed`) and when the window closes. This is the same as `MacTransport.reset()`.
- Keep the render thread free of allocations and locks. Send the state to the page from the UI thread.

## Tests

- Unit tests for the reply adapter: order of replies, timeouts and navigation.
- Service tests for the new gates: the Windows token is necessary, and other callers get 404.
- A Windows QA script, the same as `test/mac-native-frame.mjs --app`, that plays a track, seeks, loops and changes the volume. It compares the host position with the waveform playhead. Use the real tracks that `AGENTS.md` specifies.

## Risks

- NAudio adds a dependency to the self-contained app. A direct COM wrapper has no dependency but needs more code.
- Exclusive mode gives lower latency but blocks other apps. Use shared mode.
- Large tracks use a lot of memory as float PCM. Use the same `nativeBufferLimit` as macOS.
