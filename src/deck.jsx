import "./desktop-shell.css";
import { createPortal } from "react-dom";
import { canvasContext } from "./explore-ui";
import { useState, useRef, useEffect, useMemo } from "react";
import {
  VolumeX,
} from "lucide-react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  Repeat,
  PanelRight,
  AudioLines,
} from "./brand/icons";
import {
  canvasPalette,
  useApp,
  Button,
  Fav,
  KeyTag,
  time,
  Track,
  api,
} from "./common";
import { gridAt } from "./grid.mjs";
import { bandColor, readWave } from "./waveform";
function drawPhraseOverview(canvas, track, samples, width = canvas.clientWidth, height = canvas.clientHeight) {
  const duration = track.duration;
  if (!width || !height) return;
  const ctx = canvasContext(canvas, width, height);
  if (!(duration > 0) || !samples.length) return;

  function block(start, end) {
    const x = Math.round(width * start / duration);
    const right = Math.round(width * end / duration);
    const first = Math.min(samples.length - 1, Math.floor(samples.length * start / duration));
    const last = Math.ceil(samples.length * end / duration);
    let level = 0;
    for (let i = first; i < last; i++) level += samples[i];
    const energy = Math.min(1, level / (100 * Math.max(1, last - first)));
    ctx.fillStyle = `rgba(96, 165, 250, ${0.2 + energy * 0.7})`;
    ctx.fillRect(x, 0, Math.max(0, right - x - (end < duration ? 1 : 0)), height);
  }

  let start = 0;
  while (start < duration) {
    const grid = gridAt(track, start);
    const end = Math.min(duration, grid?.next > start ? grid.next : duration);
    const beat = 60 / grid?.bpm;
    const phrase = (parseInt(grid?.meter) || 4) * 8 * beat;
    const minSpan = duration * 4 / width;
    const span = Number.isFinite(phrase) && phrase > 0
      ? phrase * Math.max(1, Math.ceil(minSpan / phrase))
      : Math.max(minSpan, duration / 24);
    const anchor = grid && Number.isFinite(beat) && Number.isFinite(grid.time)
      ? grid.time + (grid.barKnown ? (1 - grid.beat) * beat : 0)
      : start;
    let boundary = anchor + Math.ceil((start - anchor) / span) * span;
    while (boundary < end) {
      if (boundary > start + 0.001) {
        block(start, boundary);
        start = boundary;
      }
      boundary += span;
    }
    block(start, end);
    start = end;
  }
}

export function Wave({ t, progress = 0, seek }) {
  const { look, requestWaveform, audio, playing } = useApp();
  const ref = useRef();
  const detail = useRef();
  const waveFrame = useRef();
  const tooltip = useRef();
  // The audio element reports time about four times a second; the playhead follows it every frame instead, without
  // re-rendering React.
  useEffect(() => {
    if (!playing || !(t.duration > 0)) return;
    let frame;
    const tick = () => {
      const a = audio.current;
      if (a && waveFrame.current)
        waveFrame.current.style.setProperty("--play-position", Math.min(1, a.currentTime / t.duration) * 100 + "%");
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, t.id, t.duration, audio]);
  const pointerTime = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / box.width;
    return Math.max(0, Math.min(1, fraction)) * t.duration;
  };
  const showTime = (event) => {
    if (event.pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    const tenths = Math.floor(pointerTime(event) * 10);
    const label = tooltip.current;
    label.textContent = time(tenths / 10).padStart(5, "0") + "." + tenths % 10;
    label.style.left = Math.max(45, Math.min(innerWidth - 45, event.clientX)) + "px";
    label.style.top = Math.max(0, box.top - 30) + "px";
    label.hidden = false;
    waveFrame.current.style.setProperty("--hover-position", pointerTime(event) / (t.duration || 1) * 100 + "%");
    waveFrame.current.dataset.hover = "";
  };
  const hideTime = () => {
    tooltip.current.hidden = true;
    delete waveFrame.current.dataset.hover;
  };
  const [wave, setWave] = useState(null);
  const bands = useMemo(() => readWave(wave?.rgb || t.rgbOverview), [wave?.rgb, t.rgbOverview]);
  const macroSamples = useMemo(
    () => bands.length
      ? Array.from({ length: bands.length / 4 }, (_, index) => bands[index * 4] * 100 / 255)
      : wave?.wave ?? [],
    [bands, wave],
  );
  useEffect(() => requestWaveform(t), [t.id, t.path, t.rgbOverview, requestWaveform]);
  useEffect(() => {
    let stale = false;
    setWave(null);
    if (t.away) return;
    api("wave", { id: t.id, rgb: true }).then((data) => {
      if (!stale) setWave(data);
    }).catch(() => {});
    return () => {
      stale = true;
    };
  }, [t.id, t.away, t.rgbOverview]);
  // Bars are drawn when the track, data, theme or size change, never per playback tick: the played part is dimmed by
  // a CSS overlay driven by --play-position. Sizes come from ResizeObserver so drawing never forces a layout.
  const sizes = useRef(new Map());
  useEffect(() => {
    const el = ref.current;
    const zoom = detail.current;
    const { secondary } = canvasPalette();
    const size = (node) => sizes.current.get(node) ?? { width: 0, height: 0 };
    function draw() {
      const { width: w, height: h } = size(el);
      if (!w || !h) return;
      const ctx = canvasContext(el, w, h);
      const scale = window.devicePixelRatio || 1;
      const snap = (value) => Math.round(value * scale) / scale;
      const count = bands.length / 4 || wave?.wave?.length || 0;
      const n = Math.min(count, Math.max(1, Math.floor(w / 2)));
      for (let i = 0; i < n; i++) {
        const start = Math.floor(i * count / n);
        const stop = Math.floor((i + 1) * count / n);
        let peak = 0, bin = start;
        for (let j = start; j < stop; j++) {
          const value = bands.length ? bands[j * 4] / 255 : wave.wave[j] / 100;
          if (value >= peak) { peak = value; bin = j; }
        }
        if (!peak) continue;
        const height = Math.max(1, (h - 2) * peak);
        ctx.fillStyle = bands.length ? bandColor(bands, bin * 4, false) : secondary;
        ctx.fillRect(snap(i * w / n), snap((h - height) / 2), Math.max(1, snap(w / n - .7)), snap(height));
      }
      for (const cue of t.cues) {
        const x = (w * cue.time) / t.duration;
        ctx.fillStyle = secondary;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 5, 0);
        ctx.lineTo(x, 6);
        ctx.fill();
      }
    }
    function drawDetail() {
      if (zoom) drawPhraseOverview(zoom, t, macroSamples, size(zoom).width, size(zoom).height);
    }
    // The first observation arrives after layout and before paint; later ones only when a canvas is resized.
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries)
        sizes.current.set(entry.target, { width: entry.contentRect.width, height: entry.contentRect.height });
      draw();
      drawDetail();
    });
    ro.observe(el);
    if (zoom) ro.observe(zoom);
    return () => ro.disconnect();
  }, [t, wave, look, bands, macroSamples]);
  return (
    <div className="wave-stack dock-wave-stack">
      <canvas className="wave-detail phrase-overview" ref={detail} aria-hidden="true" />
      <div
        className="dock-wave"
        ref={waveFrame}
        style={{ "--play-position": progress * 100 + "%" }}
      >
      <canvas
      ref={ref}
      className="wave"
      data-waveform={bands.length ? "rgb" : "amplitude"}
      tabIndex={0}
      role="slider"
      aria-label="Track position"
      aria-valuemin={0}
      aria-valuemax={Math.round(t.duration)}
      aria-valuenow={Math.round(t.duration * progress)}
      onKeyDown={(e) => {
        if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
          e.preventDefault();
          seek(
            Math.max(
              0,
              Math.min(
                t.duration,
                progress * t.duration + (e.key === "ArrowRight" ? 5 : -5),
              ),
            ),
          );
        }
      }}
      title={bands.length ? "Seek · Red: bass · Green: mids · Blue: highs" : "Seek · Amplitude waveform"}
      onPointerMove={showTime}
      onPointerLeave={hideTime}
      onPointerCancel={hideTime}
      onBlur={hideTime}
      onClick={(event) => seek(pointerTime(event))}
      />
      <i className="wave-played" aria-hidden="true" />
      </div>
      {createPortal(<span ref={tooltip} className="wave-time" hidden aria-hidden="true" />, document.body)}
    </div>
  );
}
export function Player() {
  const {
    selected: t,
    playing, readOnly,
    toggle,
    step,
    audio,
    seek,
    setPanel,
    panel,
    setTab,
    notify,
  } = useApp();
  const previousVolume = useRef(0.72);
  const [pos, setPos] = useState(0),
    [volume, setVolume] = useState(0.72),
    [loop, setLoop] = useState(false);
  useEffect(() => {
    const a = audio.current;
    a.volume = volume;
    a.loop = loop && !readOnly;
  }, [volume, loop, readOnly]);
  useEffect(() => {
    const a = audio.current;
    setPos(a.currentTime || 0);
    a.ontimeupdate = () => setPos(a.currentTime);
    a.onerror = () => {
      if (!a.src || readOnly || t?.away) return;
      if (!a.src.includes("/preview")) {
        const restart = a.dataset.auto === "true";
        a.src = "/preview?id=" + t.id;
        if (restart) a.play().catch(() => {});
      } else notify("Cannot play this file. Check its location and format.");
    };
  }, [t?.id, readOnly, t?.away]);
  return (
    <footer className="transport-dock" aria-label="Transport Dock">
      {t ? (
        <>
          <div className="now">
            <Track t={t} />
            <Fav t={t} />
          </div>
          <div className="transport">
            <Button
              label="Previous track"
              icon={SkipBack}
              onClick={() => step(-1)}
            />
            <Button
              className="play"
              label={playing ? "Pause" : "Play"}
              icon={playing ? Pause : Play}
              size={20}
              disabled={!playing && (readOnly || t.away)}
              title={readOnly ? "Sign in or renew to play." : t.away ? "Not on this device" : undefined}
              onClick={toggle}
            />
            <Button
              label="Next track"
              icon={SkipForward}
              onClick={() => step(1)}
            />
          </div>
          <div className="scrub">
            <span>{time(pos)}</span>
            <Wave t={t} progress={t.duration ? Math.min(1, pos / t.duration) : 0} seek={seek} />
            <span>{time(t.duration)}</span>
          </div>
          <div className="now-metrics">
            <b>
              {t.bpm || "—"} <small>BPM</small>
            </b>
            <KeyTag t={t} />
          </div>
          <div className="tools">
            <Button
              label="Repeat track"
              icon={Repeat}
              className={loop ? "on" : ""}
              onClick={() => setLoop(!loop)}
            />
            <Button
              label="Cue points"
              icon={AudioLines}
              onClick={() => {
                setPanel(true);
                setTab("Cues");
              }}
            />
            <Button
              label={volume ? "Mute" : "Unmute"}
              icon={volume ? Volume2 : VolumeX}
              size={19}
              onClick={() => setVolume(volume ? 0 : previousVolume.current)}
            />
            <input
              aria-label="Volume"
              type="range"
              min="0"
              max="1"
              step=".01"
              value={volume}
              onChange={(e) => {
                const value = +e.target.value;
                if (value) previousVolume.current = value;
                setVolume(value);
              }}
            />
            <Button
              label="Toggle track details"
              aria-expanded={panel}
              icon={PanelRight}
              className={panel ? "on" : ""}
              onClick={() => setPanel(!panel)}
            />
          </div>
        </>
      ) : (
        <span>Select a track to start playback.</span>
      )}
    </footer>
  );
}
export {Inspector} from "./inspector";
