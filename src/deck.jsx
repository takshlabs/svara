import { createPortal } from "react-dom";
import { canvasContext } from "./explore-ui";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useState, useRef, useEffect, useMemo } from "react";
import {
  VolumeX,
  Pencil,
  ChevronRight,
  Trash2,
  WandSparkles,
  ExternalLink,
  Music,
} from "lucide-react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  Plus,
  Heart,
  Repeat,
  Search,
  PanelRight,
  X,
  AudioLines,
} from "./brand/icons";
import { Art } from "./art";
import {
  canvasPalette,
  useApp,
  Button,
  Fav,
  BasketButton,
  dragTracks,
  KeyTag,
  time,
  Track,
  Empty,
  api,
} from "./common";
import { note, describe, match, cuesFor } from "./music.mjs";
import { MatchRulesSwitch, useRankedMatches } from "./match-rules";
import { gridAt, positionOnGrid } from "./grid.mjs";
import { matchesText, searchTerms } from "./track-search.mjs";
import { AudioMeasurements, CatalogCheck } from "./audio-profile";
import { bandColor, readWave } from "./waveform";
function drawPhraseOverview(canvas, track, samples) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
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
  const { look, requestWaveform } = useApp();
  const ref = useRef();
  const detail = useRef();
  const waveFrame = useRef();
  const tooltip = useRef();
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
  useEffect(() => {
    const el = ref.current;
    const zoom = detail.current;
    const { secondary } = canvasPalette();
    function draw() {
      const w = el.clientWidth,
        h = el.clientHeight;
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
        ctx.globalAlpha = i / n <= progress ? .78 : 1;
        ctx.fillRect(snap(i * w / n), snap((h - height) / 2), Math.max(1, snap(w / n - .7)), snap(height));
      }
      ctx.globalAlpha = 1;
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
      drawPhraseOverview(zoom, t, macroSamples);
    }
    function redraw() {
      draw();
      drawDetail();
    }
    const ro = new ResizeObserver(redraw);
    ro.observe(el);
    if (zoom) ro.observe(zoom);
    redraw();
    window.addEventListener("resize", redraw);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", redraw);
    };
  }, [t, progress, wave, look, bands, macroSamples]);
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
function InspectorArtwork({ track }) {
  const canvas = useRef(null);
  const [bitmap, setBitmap] = useState(false);
  function sample({ currentTarget: image }) {
    const size = 128;
    const ctx = canvas.current.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size);
    const threshold = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const luma = 0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2];
        const value = luma > threshold[(y % 4) * 4 + x % 4] * 16 + 8 ? 255 : 0;
        pixels.data.fill(value, i, i + 3);
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return (
    <div className="cover-frame">
    <div className="inspector-artwork cover-square">
      <Art t={track} size={400} onLoad={sample} />
      <canvas ref={canvas} width={128} height={128} hidden={!bitmap} aria-hidden="true" />
      <button type="button" aria-label="1-bit artwork" aria-pressed={bitmap} onClick={() => setBitmap(value => !value)}>
        {bitmap ? "1-BIT" : "RGB"}
      </button>
    </div>
    </div>
  );
}

function MixNext({ track, matches, onAllMatches, onPreview }) {
  const list = useRef(null);
  function updateFade() {
    const element = list.current;
    if (!element) return;
    element.toggleAttribute(
      "data-more",
      element.scrollTop + element.clientHeight < element.scrollHeight - 1,
    );
  }
  useEffect(() => {
    const observer = new ResizeObserver(updateFade);
    observer.observe(list.current);
    updateFade();
    return () => observer.disconnect();
  }, [matches]);
  return (
    <div className="quick-match">
      <header>
        <h3>Mix next</h3>
        <button onClick={onAllMatches}>
          All matches <ChevronRight size={13} />
        </button>
      </header>
      <div
        className="quick-match-list"
        role="region"
        aria-label="Mix next tracks"
        tabIndex={0}
        ref={list}
        onScroll={updateFade}
      >
        {matches.slice(0, 3).map((candidate) => (
          <button
            key={candidate.id}
            className="mini"
            title={describe(track, candidate)}
            aria-label={"Hear mix with " + candidate.title}
            onClick={() => onPreview(candidate)}
          >
            <Track t={candidate} />
            <span className="match-score">{match(track, candidate).score}%</span>
            <span className="match-preview"><Play size={11} /> Preview</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Inspector({ trigger }) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  const {
    selected: t,
    rows,
    setPanel,
    setModal,
    tab,
    setTab,
    tracks,
    trackIndex,
    select,
    seek,
    audio,
    edit,
  } = useApp();
  const [matchSearch, setMatchSearch] = useState("");
  const [matchLimit, setMatchLimit] = useState(12);
  useEffect(() => {
    setMatchSearch("");
    setMatchLimit(12);
  }, [t?.id]);
  const matches = useRankedMatches(
    t,
    tracks,
    tab === "Matches" || tab === "Overview",
  );
  const matchTerms = useMemo(() => searchTerms(matchSearch), [matchSearch]);
  const visibleMatches = useMemo(
    () =>
      !matchTerms.length
        ? matches
        : matches.filter((track) =>
            matchesText(trackIndex.get(track.id).text, matchTerms),
          ),
    [matches, trackIndex, matchTerms],
  );
  const index = useMemo(() => rows.findIndex(row => row.id === t?.id), [rows, t?.id]);
  if (!t) return null;
  const patch = (cues) => edit([t.id], { cues });
  const grid = gridAt(t, 0);
  const suggestions =
    t.suggested ?? cuesFor(t.duration, t.bpm, t.phase, t.drop || undefined);
  return (
    <motion.aside
      id="track-details"
      aria-label="Track details"
      tabIndex={-1}
      inert={!present}
      className="inspector"
      initial={{ "--closed": 1, opacity: 0 }}
      animate={{ "--closed": 0, opacity: 1 }}
      exit={{ "--closed": 1, opacity: 0 }}
      transition={{
        duration: reducedMotion ? 0 : 0.18,
        ease: [0.22, 0.8, 0.25, 1],
      }}
    >
      <header className="spec-strip">
        <span>{index < 0 ? "Outside view" : `${index + 1}/${rows.length}`}</span>
        <span className="track-spec">{t.demo ? "Sample" : [t.codec?.toUpperCase(), t.sampleRate && `${t.sampleRate / 1000} kHz`].filter(Boolean).join(" · ")}</span>
        <Button
          className="close-details"
          label="Close details"
          icon={X}
          onClick={() => {
            setPanel(false);
            requestAnimationFrame(() =>
              trigger.current?.focus({ preventScroll: true }),
            );
          }}
        />
      </header>
      <header className={"track-identity" + (tab === "Overview" ? " with-cover" : "")}>
        {tab !== "Overview" && <Art t={t} size={160} />}
        <div className="names">
          <strong title={t.title}>{t.title}</strong>
          <small title={t.artist}>{t.away && "Not on this device · "}{t.artist}</small>
        </div>
        <div className="track-identity-actions">
          <Button
            label="Edit track"
            icon={Pencil}
            size={16}
            onClick={() => setModal({ type: "edit", t })}
          />
          <Fav t={t} />
        </div>
      </header>
      <div className="details" key={t.id}>
        <div className="tabs">
          {(t.demo
            ? ["Overview", "Cues", "Matches"]
            : ["Overview", "Cues", "Matches", "Analysis"]
          ).map((x) => (
            <button
              aria-pressed={tab === x}
              className={tab === x ? "active" : ""}
              key={x}
              onClick={() => setTab(x)}
            >
              {x}
            </button>
          ))}
        </div>
        {tab === "Overview" ? (
          <>
            <InspectorArtwork key={t.id} track={t} />
            <div className="metrics">
              <div>
                <small title={t.bpmSource}>BPM</small>
                <b>{t.bpm || "—"}</b>
              </div>
              <div>
                <small title={t.keySource}>Key</small>
                <b>
                  <KeyTag t={t} /> {note(t.key)}
                </b>
              </div>
              <div>
                <small>Time</small>
                <b>{time(t.duration)}</b>
              </div>
            </div>
            {["Energy", "Danceability"].map((x, i) => {
              const value = i ? t.dance : t.energy;
              return (
                <div key={x} className="meter">
                  <span
                    title={
                      i ? "Rhythm estimate" : t.energySource || "Audio estimate"
                    }
                  >
                    {x}
                  </span>
                  <strong>{value} / 10</strong>
                  <div className="meter-leds" aria-hidden="true">
                    {Array.from({ length: 10 }, (_, step) => (
                      <i key={step} className={step < value ? "lit" : ""} />
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="traits">
              <p>
                Genre{" "}
                <span title={t.estimatedGenre ? "Estimated from audio" : ""}>
                  {t.genre}
                  {t.estimatedGenre ? " *" : ""}
                </span>
              </p>
              <p>
                Mood <span>{t.mood}</span>
              </p>
              {Number.isFinite(t.audioProfile?.integratedLufs) ? (
                <p>
                  Loudness{" "}
                  <span>{t.audioProfile.integratedLufs.toFixed(1)} LUFS</span>
                </p>
              ) : (
                !t.audioProfile &&
                Number.isFinite(t.db) && (
                  <p>
                    Loudness <span>{t.db.toFixed(1)} dBFS RMS</span>
                  </p>
                )
              )}
            </div>
            {matches.length > 0 && (
              <MixNext
                track={t}
                matches={matches}
                onAllMatches={() => setTab("Matches")}
                onPreview={(candidate) => setModal({ type: "preview", a: t, b: candidate })}
              />
            )}
            <div className="tags">
              {t.tags.map((v, i) => (
                <span key={i}>{v}</span>
              ))}
              <Button
                label="Edit tags"
                icon={Plus}
                size={14}
                onClick={() => setModal({ type: "edit", t })}
              />
            </div>
            {t.notes && <p className="notes">{t.notes}</p>}
            <div className="minor">
              {t.demo ? (
                "Sample track"
              ) : (
                <>
                  {t.codec ? t.codec.toUpperCase() + (t.sampleRate ? " · " + t.sampleRate + " Hz" : "") : t.away ? "Add the file to play it." : "Format unavailable"}
                  {t.tempoVariable && " · Variable tempo"}
                  {t.estimatedGenre && " · * Estimated genre"}
                </>
              )}
            </div>
            <a
              className="link"
              target="_blank"
              rel="noreferrer"
              href={
                "https://www.beatport.com/search?q=" +
                encodeURIComponent(t.artist + " " + t.title)
              }
            >
              Search Beatport <ExternalLink size={13} />
            </a>
          </>
        ) : tab === "Analysis" ? (
          <div className="analysis-panel">
            <AudioMeasurements track={t} />
            <h3>Tempo and key</h3>
            <dl className="audit">
              <dt>Tempo in use</dt>
              <dd>
                {t.bpm || "Unknown"} · {t.bpmSource || "Estimate"}
              </dd>
              {t.bpm > 0 && (
                <>
                  <dt title="Calculated from the tempo in use, not a second detection">
                    Other beat count
                  </dt>
                  <dd>
                    {Math.round(t.bpm * (t.bpm >= 120 ? 50 : 200)) / 100} BPM ·{" "}
                    {t.bpm >= 120 ? "half-time" : "double-time"}
                  </dd>
                </>
              )}
              <dt>Signal estimate</dt>
              <dd>{t.detectedBpm || "Unknown"}</dd>
              {t.detectedBpm > 0 && Number.isFinite(t.tempoConfidence) && (
                <>
                  <dt title="Relative strength of the tempo estimate, not a probability">
                    Tempo confidence index
                  </dt>
                  <dd>{Math.round(100 * t.tempoConfidence)} / 100</dd>
                </>
              )}
              {t.alternateBpm > 0 && (
                <>
                  <dt>Alternate tempo</dt>
                  <dd>{t.alternateBpm}</dd>
                </>
              )}
              <dt>Key in use</dt>
              <dd>
                {t.key || "Unknown"} · {t.keySource || "Estimate"}
              </dd>
              <dt>Signal estimate</dt>
              <dd>{t.detectedKey || "Unknown"}</dd>
              {t.detectedKey && Number.isFinite(t.keyConfidence) && (
                <>
                  <dt title="Relative strength of the key estimate, not a probability">
                    Key confidence index
                  </dt>
                  <dd>{Math.round(100 * t.keyConfidence)} / 100</dd>
                </>
              )}
              <dt>Energy</dt>
              <dd>
                {t.energy} · {t.energySource || "Estimate"}
              </dd>
            </dl>
            {t.tempoVariable && (
              <p className="minor">Tempo varies across this track.</p>
            )}
            {t.rekordbox?.tempos?.length > 0 && (
              <details className="model-tags">
                <summary>
                  Rekordbox beat grid <small>{t.rekordbox.tempos.length}</small>
                </summary>
                <dl className="audit">
                  {t.rekordbox.tempos.map((g, i) => (
                    <div className="grid-segment" key={i}>
                      <dt>
                        {time(g.time)} · Beat {g.beat}
                      </dt>
                      <dd>
                        {g.bpm} BPM · {g.meter}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            <CatalogCheck track={t} />
            <h3>
              Audio tags <small>YAMNet</small>
            </h3>
            {t.ml?.tags?.length > 0 ? (
              <>
                <div className="tags model-tags">
                  {t.ml.tags.map((label) => (
                    <button
                      key={label}
                      disabled={t.tags.includes(label)}
                      title={"Add tag " + label}
                      onClick={() =>
                        edit([t.id], { tags: [...new Set([...t.tags, label])] })
                      }
                    >
                      {label}
                      {t.tags.includes(label) ? " ✓" : " +"}
                    </button>
                  ))}
                </div>
                <p className="minor">Select a tag to keep it.</p>
              </>
            ) : (
              <p className="minor">
                {t.ml
                  ? "The model produced no tag suggestions."
                  : "Audio tags are unavailable for this track."}
              </p>
            )}
          </div>
        ) : tab === "Cues" ? (
          <>
            <div className="cueControls">
              <Button
                icon={Plus}
                onClick={() =>
                  patch([
                    ...t.cues,
                    {
                      name: "Cue " + (t.cues.length + 1),
                      time: audio.current.currentTime,
                      type: 0,
                      num: -1,
                    },
                  ])
                }
              >
                Add cue
              </Button>
              <Button
                icon={WandSparkles}
                disabled={!suggestions.length || t.tempoVariable}
                onClick={() => {
                  const extra = suggestions.filter(
                    (c) =>
                      !t.cues.some(
                        (existing) => Math.abs(existing.time - c.time) < 0.15,
                      ),
                  );
                  if (!extra.length) return;
                  patch([
                    ...t.cues,
                    ...extra.map((c) => ({
                      ...c,
                      time: positionOnGrid(t, c.time, true),
                      type: 0,
                      num: -1,
                      suggested: true,
                    })),
                  ]);
                }}
              >
                Add suggestions
              </Button>
            </div>
            {t.cues.map((c, i) => (
              <div key={i + "-" + c.time + "-" + c.name} className="cue">
                <button
                  title="Play from cue"
                  onClick={() => seek(c.time, true)}
                >
                  {time(c.time)}
                </button>
                <span
                  className="cue-slot"
                  title={
                    c.type === 4
                      ? "Loop"
                      : c.suggested
                        ? "Suggested cue"
                        : "Cue"
                  }
                  style={{
                    "--cue": c.color
                      ? "rgb(" + c.color.join(",") + ")"
                      : undefined,
                  }}
                >
                  {Number.isInteger(c.num) && c.num >= 0
                    ? String.fromCharCode(65 + c.num)
                    : c.type === 4
                      ? "Loop"
                      : "M"}
                </span>
                <input
                  aria-label="Cue name"
                  defaultValue={c.name}
                  onBlur={(e) => {
                    const v = e.target.value;
                    if (v !== c.name)
                      patch(
                        t.cues.map((x) => (x === c ? { ...x, name: v } : x)),
                      );
                  }}
                />
                <Button
                  icon={Pencil}
                  size={14}
                  label="Edit cue"
                  onClick={() => setModal({ type: "cue", t, c, i })}
                />
                <Button
                  icon={Trash2}
                  label="Delete cue"
                  size={15}
                  onClick={() => patch(t.cues.filter((x) => x !== c))}
                />
              </div>
            ))}
            {grid?.source === "Rekordbox" && (
              <p className="minor">M · Memory cue</p>
            )}
            {t.cueConflict && (
              <p className="minor">
                Compare local cue edits with the Rekordbox snapshot before
                export.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="pick-search match-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search transition matches"
                placeholder="Track, artist, BPM, key…"
                value={matchSearch}
                onChange={(e) => {
                  setMatchSearch(e.target.value);
                  setMatchLimit(12);
                }}
              />
              {matchSearch && (
                <Button
                  icon={X}
                  size={14}
                  label="Clear match search"
                  onClick={() => {
                    setMatchSearch("");
                    setMatchLimit(12);
                  }}
                />
              )}
            </div>
            <MatchRulesSwitch />
            <p className="pick-status" role="status">
              Showing {Math.min(visibleMatches.length, matchLimit)} of{" "}
              {visibleMatches.length} matches
            </p>
            {visibleMatches.slice(0, matchLimit).map((m) => (
              <div
                className="mini"
                key={m.id}
                title={describe(t, m)}
                draggable
                onDragStart={(e) => dragTracks(e, [m.id])}
                onClick={() => select(m)}
              >
                <Track t={m} />
                <em>{match(t, m).score}/100</em>
                <BasketButton t={m} size={13} />
                <Button
                  icon={Play}
                  size={13}
                  label={"Preview transition to " + m.title}
                  onClick={(e) => {
                    e.stopPropagation();
                    setModal({ type: "preview", a: t, b: m });
                  }}
                />
              </div>
            ))}
            {!visibleMatches.length && (
              <Empty>
                {matches.length
                  ? "No transition matches for this search."
                  : "Import more tracks to find matches."}
              </Empty>
            )}
            {visibleMatches.length > matchLimit && (
              <Button
                className="pick-more"
                onClick={() => setMatchLimit(matchLimit + 12)}
              >
                Show more matches
              </Button>
            )}
          </>
        )}
      </div>
    </motion.aside>
  );
}
