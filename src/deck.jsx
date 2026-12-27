import { createPortal } from "react-dom";
import { canvasContext } from "./explore-ui";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useState, useRef, useEffect, useMemo } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  PanelRight,
  X,
  Pencil,
  Plus,
  Heart,
  ChevronRight,
  Trash2,
  WandSparkles,
  ExternalLink,
  Repeat,
  Music,
  AudioLines,
  Search,
} from "lucide-react";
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
// Mouse commands fire on press. Touch can still cancel by scrolling.
function press(action) {
  return {
    onPointerDown(e) {
      const immediate = e.pointerType === "mouse" && e.button === 0 && !e.ctrlKey;
      e.currentTarget.toggleAttribute("data-pressed", immediate);
      if (immediate) action(e);
    },
    onClick(e) {
      const handled = e.currentTarget.hasAttribute("data-pressed");
      e.currentTarget.removeAttribute("data-pressed");
      if (!e.detail || !handled) action(e);
    },
  };
}

function tintPlayer({ currentTarget: image }) {
  const surface = document.createElement("canvas");
  surface.width = surface.height = 32;
  const ctx = surface.getContext("2d");
  ctx.drawImage(image, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  const bins = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [r, g, b] = pixels.subarray(i, i + 3);
    const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(key) || [0, 0, 0, 0];
    bin[0] += r;
    bin[1] += g;
    bin[2] += b;
    bin[3]++;
    bins.set(key, bin);
  }
  const colors = [...bins.values()].sort((a, b) => b[3] - a[3]);
  const player = image.closest("footer");
  if (!player || !colors.length) return;
  ["primary", "secondary"].forEach((name, i) => {
    const [r, g, b, count] = colors[i] || colors[0];
    player.style.setProperty("--ambient-" + name, `rgb(${r/count} ${g/count} ${b/count})`);
  });
}

export function Wave({ t, progress = 0, seek, label = "Track position" }) {
  const { look } = useApp();
  const ref = useRef();
  const tip = useRef(null);
  function pointerTime(e) {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * t.duration;
  }
  function showTime(e) {
    const point = Math.floor(pointerTime(e) * 10);
    const el = tip.current;
    el.textContent = time(point / 10).padStart(5, "0") + "." + point % 10;
    el.style.left = Math.max(48, Math.min(innerWidth - 48, e.clientX)) + "px";
    el.style.top = Math.max(0, e.currentTarget.getBoundingClientRect().top - 30) + "px";
    el.hidden = false;
  }
  const [wave, setWave] = useState([]);
  useEffect(() => {
    let stale = false;
    setWave([]);
    api("wave", { id: t.id, bands: true }).then((data) => {
      if (!stale) setWave(data || []);
    });
    return () => {
      stale = true;
    };
  }, [t.id]);
  useEffect(() => {
    const el = ref.current;
    const { accent, secondary, success } = canvasPalette();
    const palette = [secondary, success, accent];
    function draw() {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const ctx = canvasContext(el, w, h);
      const ratio = window.devicePixelRatio || 1;
      const snap = value => Math.round(value * ratio) / ratio;
      const n = Math.floor(w / 2.7),
        data = wave.samples || wave;
      if (!data.length) return;
      for (let i = 0; i < n; i++) {
        const v = data[Math.floor((i / n) * data.length)] / 100;
        const height = Math.max(2, h * v * 0.98);
        const band = wave.bands?.[Math.floor(i * wave.bands.length / n)];
        ctx.fillStyle = palette[band] || (i / n <= progress ? accent : secondary);
        ctx.globalAlpha = i / n <= progress ? 1 : 0.34 + v * 0.46;
        ctx.fillRect(snap(i * w / n), snap((h - height) / 2), snap(1.65), snap(height));
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = accent;
      ctx.fillRect(snap(w * progress), 2, snap(1.5), h - 4);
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
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    draw();
    window.addEventListener("resize", draw);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", draw);
    };
  }, [t, progress, wave, look]);
  return (
    <>
    <canvas
      ref={ref}
      className="wave"
      tabIndex={0}
      role="slider"
      aria-label={label}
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
      onPointerMove={showTime}
      onPointerLeave={() => { tip.current.hidden = true; }}
      onPointerCancel={() => { tip.current.hidden = true; }}
      {...press(e => seek(pointerTime(e)))}
    />
    {createPortal(<span className="wave-tip" ref={tip} hidden aria-hidden="true" />, document.body)}
    </>
  );
}
export function Player() {
  const {
    selected: t,
    playing,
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
    a.loop = loop;
  }, [volume, loop]);
  useEffect(() => {
    const a = audio.current;
    setPos(a.currentTime || 0);
    a.ontimeupdate = () => setPos(a.currentTime);
    a.onerror = () => {
      if (!a.src) return;
      if (!a.src.includes("/preview")) {
        const restart = a.dataset.auto === "true";
        a.src = "/preview?id=" + t.id;
        if (restart) a.play().catch(() => {});
      } else notify("Cannot play this file. Check its location and format.");
    };
  }, [t?.id]);
  return (
    <footer>
      {t ? (
        <>
          <div className="now">
            <Track t={t} onArtLoad={tintPlayer} />
            <Fav t={t} />
          </div>
          <div className="transport">
            <Button
              label="Previous track"
              icon={SkipBack}
              {...press(() => step(-1))}
            />
            <Button
              className="play"
              label={playing ? "Pause" : "Play"}
              icon={playing ? Pause : Play}
              size={20}
              {...press(toggle)}
            />
            <Button
              label="Next track"
              icon={SkipForward}
              {...press(() => step(1))}
            />
          </div>
          <div className="scrub">
            <span>{time(pos)}</span>
            <Wave t={t} progress={pos / t.duration} seek={seek} />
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
function CoverFrame({ track }) {
  const [bitmap, setBitmap] = useState(false);
  const [swatches, setSwatches] = useState([]);
  const canvas = useRef(null);
  function sample({ currentTarget: image }) {
    const ctx = canvas.current.getContext("2d");
    ctx.drawImage(image, 0, 0, 128, 128);
    const pixels = ctx.getImageData(0, 0, 128, 128);
    const data = pixels.data;
    const colors = [];
    for (let y of [32, 96]) {
      for (let x of [16, 48, 80, 112]) {
        const i = (128 * y + x) * 4;
        colors.push(`rgb(${data[i]} ${data[i+1]} ${data[i+2]})`);
      }
    }
    setSwatches(colors);
    // Ordered dithering keeps the bitmap stable across redraws.
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let i = 0; i < data.length; i += 4) {
      const luma = .299 * data[i] + .587 * data[i+1] + .114 * data[i+2];
      const threshold = bayer[((i >> 9) % 4) * 4 + ((i >> 2) % 4)];
      data.fill(luma > threshold * 16 + 8 ? 255 : 0, i, i + 3);
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return (
    <div className="cover-frame">
      <Art t={track} size={400} onLoad={sample} />
      <canvas ref={canvas} width="128" height="128" hidden={!bitmap} aria-hidden="true" />
      <button aria-label="1-bit artwork" aria-pressed={bitmap} onClick={() => setBitmap(!bitmap)}>
        {bitmap ? "1-BIT" : "RGB"}
      </button>
      <div className="cover-strip" aria-hidden="true">
        <span>{swatches.map((background, i) => <i key={i} style={{ background }} />)}</span>
        {track.bpm || "—"} BPM · {track.key || "—"}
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
        duration: reducedMotion ? 0 : present ? 0.26 : 0.19,
        ease: [0.22, 0.8, 0.25, 1],
      }}
    >
      <div className="spec-strip">
        <span>{index < 0 ? "Outside view" : `${index + 1}/${rows.length}`}</span>
        {t.demo ? "Sample" : [t.codec?.toUpperCase(), t.sampleRate && `${t.sampleRate / 1000} kHz`].filter(Boolean).join(" · ")}
      </div>
      <header className="track-identity">
        <Art t={t} size={160} />
        <div>
          <div className="names">
            <strong title={t.title}>{t.title}</strong>
            <small title={t.artist}>{t.artist}</small>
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
        </div>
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
            <CoverFrame track={t} />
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
              <div className="quick-match">
                <header>
                  <h3>Mix next</h3>
                  <button onClick={() => setTab("Matches")}>
                    All matches <ChevronRight size={13} />
                  </button>
                </header>
                {matches.slice(0, 3).map((m) => (
                  <button
                    key={m.id}
                    className="mini"
                    title={describe(t, m)}
                    aria-label={"Hear mix with " + m.title}
                    onClick={() => setModal({ type: "preview", a: t, b: m })}
                  >
                    <Track t={m} />
                    <em>{match(t, m).score}</em>
                    <Play size={12} />
                  </button>
                ))}
              </div>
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
                  {t.codec.toUpperCase()} · {t.sampleRate} Hz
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
                  {...press(() => seek(c.time, true))}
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
