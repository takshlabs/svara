export async function checkStudio(tracks, expectedWave) {
  const native = Boolean(expectedWave);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(check, label, timeout = 12000) {
    const deadline = performance.now() + timeout;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (performance.now() > deadline) throw Error(label + " | " + (document.querySelector(".toast")?.textContent ?? ""));
      await sleep(25);
    }
  }

  const dock = await waitFor(() => document.querySelector(".transport-dock"), "The deck did not open.");
  const button = name => dock.querySelector('button[aria-label="' + name + '"]');
  const bridge = window.webkit?.messageHandlers?.transport;
  const player = document.querySelector("audio");
  if (native ? !bridge || player : bridge || !player) throw Error("The app opened the wrong audio transport.");
  const cape = tracks.find(track => track.title === "Cape Reinga");
  const target = 88.3;
  const nativeState = () => bridge.postMessage(null);
  const wave = () => dock.querySelector(".deck-overview canvas");
  const lane = () => dock.querySelector(".deck-lane");
  const duration = native ? expectedWave.totalFrames / expectedWave.sampleRate : cape.duration;
  function gesture(surface, x, draggedTo) {
    const send = (type, clientX) => {
      const event = new PointerEvent(type, { button: 0, pointerId: 1, bubbles: true });
      Object.defineProperty(event, "clientX", { value: clientX });
      surface.dispatchEvent(event);
    };
    // The synthetic pointer has no capture session. The seek handlers are the same.
    surface.setPointerCapture = () => {};
    try {
      send("pointerdown", x);
      if (draggedTo !== undefined) send("pointermove", draggedTo);
      send("pointerup", draggedTo ?? x);
    } finally {
      delete surface.setPointerCapture;
    }
  }
  function at(seconds) {
    const surface = wave();
    const box = surface.getBoundingClientRect();
    gesture(surface, box.left + box.width * seconds / duration);
  }
  const pcmWaveforms = () => [lane(), wave()].every(canvas => canvas?.dataset.waveformSource === "pcm");
  async function readNativeWave(token) {
    const response = await fetch("/native-wave", {
      method: "POST", headers: { "X-Taal": "1" }, body: JSON.stringify({ token }),
    });
    if (!response.ok) throw Error("The native waveform request failed.");
    return response.json();
  }
  const frameAt = async (seconds) => {
    const s = await nativeState();
    if (s.error) throw Error(s.error);
    return !s.playing && s.frame === Math.round(seconds * expectedWave.sampleRate);
  };
  function select(track) {
    const row = document.querySelector('[data-track-id="' + track.id + '"]');
    if (!row) throw Error("Cannot find the " + track.title + " row.");
    row.click();
  }
  const title = track => dock.querySelector(".now")?.textContent.includes(track.title);
  await waitFor(() => title(cape) || document.querySelector('[data-track-id="' + cape.id + '"]'), "Cape Reinga is missing.");
  if (!title(cape)) select(cape);
  await waitFor(() => title(cape) && wave()?.getBoundingClientRect().width > 0, "Cape Reinga did not load.");
  let capeToken;
  if (native) {
    await waitFor(pcmWaveforms, "Both waveforms must render the native PCM data.");
    const state = await nativeState();
    capeToken = state.waveform;
    const measured = await readNativeWave(capeToken);
    for (const key of ["sampleRate", "totalFrames", "framesPerColumn"])
      if (measured[key] !== expectedWave[key]) throw Error("Incorrect PCM waveform " + key);
    const columns = atob(measured.data);
    const peaks = atob(expectedWave.peaks);
    if (columns.length !== peaks.length * 4) throw Error("PCM waveform lost the final column.");
    for (let i = 0; i < peaks.length; i++) {
      if (columns[i * 4] !== peaks[i]) throw Error("PCM waveform selected incorrect source frames for column " + i);
    }
    if (Math.abs(cape.duration - duration) < 10 ||
        Number(lane().getAttribute("aria-valuemax")) !== Math.round(duration))
      throw Error("The native deck used the stored track duration.");
    at(target);
    await waitFor(() => frameAt(target), "The overview did not select native frame 3,894,030.");
    const panel = wave().parentElement;
    await waitFor(() => Math.abs(parseFloat(panel.style.getPropertyValue("--play")) - target / duration * 100) < 0.001,
      "The overview cursor did not use the PCM frame axis.");
    at(target + 2);
    await waitFor(() => frameAt(target + 2), "The overview did not select the moving-lane test start.");
    await waitFor(() => dock.querySelector(".deck-read span")?.textContent === "1:30.3",
      "The moving lane did not draw its start position.");
    const surface = lane();
    const x = surface.getBoundingClientRect().left + surface.getBoundingClientRect().width / 2;
    const pixelsPerSecond = surface.width / devicePixelRatio / (8 * 4 * 60 / cape.bpm);
    gesture(surface, x, x + 2 * pixelsPerSecond);
    await waitFor(() => frameAt(target), "The moving waveform did not select native frame 3,894,030.");
    await waitFor(() => window.webkit.messageHandlers.qaCapture.postMessage("ready"),
      "The Core Audio tap did not start.", 40000);
  } else {
    await waitFor(() => [lane(), wave()].every(canvas => canvas?.dataset.waveformSource === "detail"),
      "The rollback did not restore the WebKit waveform source.");
    at(target);
  }
  await waitFor(() => dock.querySelector(".deck-read span")?.textContent === "1:28.3",
    "The deck did not display 1:28.3.");
  (await waitFor(() => button("Play"), "The Play button did not return.")).click();
  await waitFor(() => button("Pause"), "Play did not start.");
  if (native) {
    await waitFor(async () => {
      const s = await nativeState();
      return s.playing && s.frame >= (target + 0.45) * 44100;
    }, "The native clock did not advance.");
  } else {
    await waitFor(() => !player.seeking && !player.paused && player.currentTime >= target + 0.45 &&
      player.currentTime < target + 3, "WebKit did not play at 1:28.3.");
    if (!player.currentSrc.includes("format=alac")) throw Error("WebKit did not use the lossless FLAC seek fix.");
  }

  button("Pause").click();
  await waitFor(() => button("Play"), "Pause did not finish.");
  if (native) {
    const pause = await waitFor(async () => {
      const s = await nativeState();
      return !s.playing && s.frame >= (target + 0.45) * 44100 && s.frame;
    }, "The output did not pause.");
    await sleep(120);
    if ((await nativeState()).frame !== pause) throw Error("The native clock advanced while paused.");
    (await waitFor(() => button("Play"), "The Play button did not return.")).click();
    await waitFor(async () => (await nativeState()).frame > pause + 1024, "Resume did not advance.");
    at(76);
    await waitFor(async () => {
      const s = await nativeState();
      return s.playing && s.frame >= 76.35 * 44100 && s.frame < 77 * 44100;
    }, "The buildup did not play before the live seek.");
    at(88.3);
    await waitFor(async () => {
      const s = await nativeState();
      return s.playing && s.frame >= 88.65 * 44100 && s.frame < 89.3 * 44100;
    }, "The live seek did not reach the drop.");
    at(76); at(130); at(89); at(88.3);
    await waitFor(async () => {
      const s = await nativeState();
      return s.playing && s.frame >= 3894030 && s.frame < 3894030 + 8820;
    }, "Rapid seeks did not land at the final target.");
    const surface = lane();
    const box = surface.getBoundingClientRect();
    function hold(type, dx) {
      surface.dispatchEvent(new PointerEvent(type, {
        button: 0, pointerId: 2, bubbles: true,
        clientX: box.left + 0.54 * box.width + dx, clientY: box.top + 0.6 * box.height,
      }));
    }
    surface.setPointerCapture = () => {};
    try {
      hold("pointerdown", 0);
      const frozen = await waitFor(async () => {
        const s = await nativeState();
        return !s.playing && s.frame;
      }, "The hold did not pause the native engine.");
      await sleep(250);
      hold("pointermove", -40);
      await sleep(150);
      const dragged = await nativeState();
      if (dragged.playing || dragged.frame !== frozen) throw Error("The engine moved before release.");
      hold("pointerup", -40);
      await waitFor(async () => {
        const s = await nativeState();
        return s.playing && s.frame > frozen + 2048;
      }, "The engine did not resume after release.");
    } finally {
      delete surface.setPointerCapture;
    }
    (await waitFor(() => button("Pause"), "The deck did not resume.")).click();
    await waitFor(() => button("Play"), "The deck did not stop after rapid seeks.");
  }

  let previous = native ? (await nativeState()).generation : null;
  for (const track of tracks.filter(item => item !== cape)) {
    select(track);
    await waitFor(() => title(track), "The deck did not switch to " + track.title);
    (await waitFor(() => button("Play"), "The Play button did not return for " + track.title)).click();
    if (native) {
      previous = await waitFor(async () => {
        const s = await nativeState();
        if (s.error) throw Error(s.error);
        return s.generation > previous && s.playing && s.frame > 1024 && s.frame < 44100 * 2 && s.generation;
      }, "Native playback did not start on " + track.title);
      await waitFor(pcmWaveforms, "The two PCM waveforms did not load for " + track.title);
      if ((await nativeState()).waveform === capeToken || (await readNativeWave(capeToken)).data)
        throw Error("A track switch kept Cape Reinga's waveform active.");
    } else {
      await waitFor(() => player.dataset.id === track.id && !player.paused &&
        player.currentTime > 0.04 && player.currentTime < 2, "WebKit did not switch to " + track.title);
    }
    await waitFor(() => button("Pause"), "The track did not start.");
    button("Pause").click();
    await waitFor(() => button("Play"), "Pause did not finish on " + track.title);
  }
  if (native) {
    select(cape);
    await waitFor(() => title(cape) && pcmWaveforms(), "The fallback test could not load Cape Reinga.");
    at(target);
    await waitFor(() => frameAt(target), "The fallback test could not select 1:28.3.");
    button("Play").click();
    await waitFor(() => button("Pause"), "Native playback did not start before the output interruption.");
    await waitFor(async () => {
      const s = await nativeState();
      return s.playing && s.frame > 88.6 * expectedWave.sampleRate;
    }, "Native playback did not advance before the output interruption.");
    await window.webkit.messageHandlers.qaCapture.postMessage("interrupt-output");
    const fallback = await waitFor(() => {
      const a = document.querySelector("audio");
      return a?.dataset.id === cape.id && !a.paused && !a.seeking && a.currentTime >= 88.5 && a.currentTime < 91 && a;
    }, "WebKit did not resume near the selected position after the output interruption.");
    if (!fallback.currentSrc.includes("format=alac")) throw Error("Automatic rollback did not select ALAC.");
    await waitFor(() => [lane(), wave()].every(canvas => canvas.dataset.waveformSource === "detail"),
      "Automatic rollback did not restore both WebKit waveforms.");
    await waitFor(() => button("Pause"), "WebKit did not report playback after automatic rollback.");
    button("Pause").click();
    await waitFor(() => fallback.paused && button("Play"), "Pause did not work after automatic rollback.");
  }
  return native ? "Default native playback, both PCM waveforms, rapid seeks, track switches, and automatic WebKit rollback passed."
    : "WebKit rollback seek, play, pause, and track switches passed.";
}
