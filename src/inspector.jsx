import { useState, useMemo, useRef, useEffect } from "react";
import { motion, useReducedMotion, useIsPresent } from "motion/react";
import {
  Pencil,
  Pin,
  ChevronRight,
  ChevronLeft,
  Trash2,
  WandSparkles,
  ExternalLink,
  FolderOpen,
  ArrowUpRight,
  Pause,
  Play,
  Plus,
  Search,
  X,
  ChevronDown,
} from "lucide-react";
import { Art } from "./art";
import { useArtworkPalette } from "./artwork-palette";
import {
  useApp,
  Button,
  Fav,
  BasketButton,
  dragTracks,
  time,
  Empty,
  api,
  revealLabel,
} from "./common";
import { note, describe, match, cuesFor } from "./music.mjs";
import { MatchRulesSwitch, useRankedMatches } from "./match-rules";
import { gridAt, positionOnGrid, tempoChange } from "./grid.mjs";
import { matchesText, searchTerms } from "./track-search.mjs";
import { AudioMeasurements, CatalogCheck } from "./audio-profile";
import { readWave } from "./waveform";
import { SelectMenu } from "./select-menu";

const tabs = ["Overview", "Cues", "Matches", "Analysis"];
const clampWidth = (value) => Math.min(420, Math.max(300, Math.round(value)));
function ResizeHandle() {
  const {
    theme: { width, setWidth },
  } = useApp();
  const drag = useRef(null);
  return (
    <div
      className="resize-inspector"
      role="separator"
      aria-label="Inspector width"
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={300}
      aria-valuemax={420}
      tabIndex={0}
      onKeyDown={(e) => {
        if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        setWidth(
          e.key === "Home"
            ? 300
            : e.key === "End"
              ? 420
              : clampWidth(width + (e.key === "ArrowLeft" ? 8 : -8)),
        );
      }}
      onDoubleClick={() => setWidth(328)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        drag.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.next = clampWidth(d.width + d.x - e.clientX);
        e.currentTarget.parentElement.style.setProperty(
          "--detail",
          d.next + "px",
        );
      }}
      onLostPointerCapture={() => {
        if (drag.current?.next) setWidth(drag.current.next);
        drag.current = null;
      }}
    />
  );
}

function InspectorArtwork({ track, onLoad }) {
  const canvas = useRef(null);
  const [large, enlarge] = useState(false);
  const { bitmap, setBitmap, toggle, playing, selected } = useApp();
  function sample({ currentTarget: image }) {
    onLoad({ currentTarget: image });
    const size = 128;
    const ctx = canvas.current.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size);
    const threshold = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const luma =
          0.299 * pixels.data[i] +
          0.587 * pixels.data[i + 1] +
          0.114 * pixels.data[i + 2];
        const value =
          luma > threshold[(y % 4) * 4 + (x % 4)] * 16 + 8 ? 255 : 0;
        pixels.data.fill(value, i, i + 3);
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return (
    <div className="inspector-artwork">
      <button
        className="open-art"
        aria-label="Enlarge artwork"
        onClick={() => enlarge(true)}
      >
        <Art t={track} size={600} onLoad={sample} />
        <canvas
          ref={canvas}
          width={128}
          height={128}
          hidden={!bitmap}
          aria-hidden="true"
        />
      </button>
      <button
        className="bit-switch"
        aria-label="1-bit artwork"
        aria-pressed={bitmap}
        onClick={() => setBitmap((v) => !v)}
      >
        {bitmap ? "1-BIT" : "RGB"}
      </button>
      <Button
        className="cover-play"
        label="Play or pause inspected track"
        icon={playing && selected?.id === track.id ? Pause : Play}
        onClick={() => toggle(track)}
      />
      {large && (
        <dialog
          aria-label="Artwork"
          className="large-art"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => enlarge(false)}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => e.currentTarget.close()}
        >
          <Art t={track} big />
        </dialog>
      )}
    </div>
  );
}

function Meter({ t, field, label }) {
  const { edit, readOnly } = useApp();
  const value = t[field],
    manual = t.edits?.includes(field);
  const name = field === "dance" ? "Danceability" : "Energy";
  const source = manual ? "Manual override" : "Automatic estimate";
  const set = (level) => {
    const next = Math.max(1, Math.min(10, level));
    if (next !== value) edit([t.id], { [field]: next });
  };
  return (
    <div
      className="pip-meter"
      title={name + " · " + source + " · Select a level to override"}
    >
      <span>
        {label}
        {manual && <i aria-label="Manual override" />}
      </span>
      <b>{value ?? "—"}</b>
      {/* One slider instead of ten buttons: one tab stop, arrow keys or 1–9/0 to set, a click on a level to pick it. */}
      <div
        role="slider"
        tabIndex={readOnly ? -1 : 0}
        aria-label={name}
        aria-valuemin={1}
        aria-valuemax={10}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value ? value + " of 10, " + source.toLowerCase() : "Not measured"}
        aria-disabled={readOnly || undefined}
        onClick={(e) => {
          const level = Number(e.target.closest("[data-level]")?.dataset.level);
          if (!readOnly && level) set(level);
        }}
        onKeyDown={(e) => {
          if (readOnly) return;
          const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          const next = step
            ? (value ?? 5) + step
            : e.key === "Home" ? 1 : e.key === "End" ? 10 : /^[0-9]$/.test(e.key) ? Number(e.key) || 10 : null;
          if (next == null) return;
          e.preventDefault();
          e.stopPropagation();
          set(next);
        }}
      >
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} data-level={i + 1} className={i < value ? "lit" : ""} aria-hidden="true" />
        ))}
      </div>
    </div>
  );
}

function genreParts(value) {
  const parts = [];
  for (let part of (value || "").split(/\s*[/;]\s*/)) {
    for (const prev of parts)
      if (part.toLowerCase().endsWith(" " + prev.toLowerCase()))
        part = part.slice(0, -prev.length).trim();
    if (part && !parts.some((p) => p.toLowerCase() === part.toLowerCase()))
      parts.push(part);
  }
  return parts;
}
function QuickTags({ t }) {
  const [typing, setTyping] = useState(false);
  const { edit, readOnly, notify } = useApp();
  const genres = genreParts(t.genre);
  const tags = [
    ...genres.map((v, i) => [
      v,
      { genre: genres.filter((_, j) => j !== i).join(" / ") },
      "Genre",
    ]),
    ...(t.mood ? [[t.mood, { mood: "" }, "Mood"]] : []),
    ...t.tags.map((v) => [v, { tags: t.tags.filter((x) => x !== v) }, "Tag"]),
  ];
  return (
    <div className="quick-tags">
      {tags.map(([v, patch, type], i) => (
        <button
          key={i}
          title={type + " · " + v}
          aria-label={"Remove " + type + " " + v}
          disabled={readOnly}
          onClick={() => edit([t.id], patch)}
        >
          <span>{v}</span>
          <X size={10} />
        </button>
      ))}
      {typing ? (
        <input
          autoFocus
          aria-label="New tag"
          maxLength={200}
          placeholder="Tag name"
          onBlur={() => setTyping(false)}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Escape" || e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              const tag = e.target.value.trim();
              if (e.key === "Enter" && tag)
                edit([t.id], { addTag: tag }).catch((e) => notify(e.message));
              setTyping(false);
            }
          }}
        />
      ) : (
        <button disabled={readOnly} onClick={() => setTyping(true)}>
          + tag
        </button>
      )}
    </div>
  );
}

function Hero({ t, colors, onLoad }) {
  const { setModal, go, setFilters, setSearch } = useApp();
  return (
    <section className="track-hero">
      <div className="hero-grid">
        <div>
          <InspectorArtwork track={t} onLoad={onLoad} />
          <div className="swatches" aria-hidden>
            {colors.map((color, i) => (
              <i key={i} style={{ background: color }} />
            ))}
          </div>
        </div>
        <div className="telemetry">
          <div className="metrics">
            <div>
              <small title={t.bpmSource}>BPM</small>
              <b>{t.bpm || "—"}</b>
            </div>
            <div>
              <small>RMS</small>
              <b title="dBFS RMS">
                {Number.isFinite(t.db) ? t.db.toFixed(1) + " dB" : "—"}
              </b>
            </div>
            <div>
              <small title={t.keySource}>KEY</small>
              <b>
                {t.key ? (
                  <>
                    <i
                      className="key-dot"
                      style={{ "--key-hue": parseInt(t.key) * 30 + "deg" }}
                    />
                    {t.key} {note(t.key)}
                  </>
                ) : (
                  "—"
                )}
              </b>
            </div>
            <div>
              <small>TIME</small>
              <b>{time(t.duration)}</b>
            </div>
          </div>
          <Meter t={t} field="energy" label="ENG" />
          <Meter t={t} field="dance" label="DNC" />
        </div>
      </div>
      <div className="hero-title">
        <strong title={t.title}>{t.title}</strong>
        <Button
          icon={Pencil}
          size={14}
          label="Edit track"
          onClick={() => setModal({ type: "edit", t })}
        />
        <Fav t={t} />
      </div>
      <button
        className="artist-filter"
        title={"Show tracks by " + t.artist}
        onClick={() => {
          go("all");
          setSearch("");
          setFilters({ artist: t.artist });
        }}
      >
        {t.artist}
      </button>
      <QuickTags t={t} />
    </section>
  );
}
function neighbors(key) {
  if (!/^(?:[1-9]|1[0-2])[AB]$/.test(key)) return [];
  const n = parseInt(key),
    mode = key.at(-1);
  return [
    ((n + 10) % 12) + 1 + mode,
    key,
    (n % 12) + 1 + mode,
    n + (mode === "A" ? "B" : "A"),
  ];
}
function Harmonic({ t, filter, setFilter }) {
  const { go, setFilters, setSearch } = useApp();
  const keys = neighbors(t.key);
  const toggle = (k) => setFilter(k === filter ? "" : k);
  if (!keys.length && !t.bpm) return null;
  return (
    <section className="harmonic">
      <div>
        <strong>Harmonic</strong>
        {t.bpm > 0 && (
          <button
            aria-pressed={filter === "tempo"}
            onClick={() => toggle("tempo")}
            title="Find half-time and double-time matches"
          >
            {t.bpm >= 120 ? "½× " : "2× "}
            {+(t.bpm * (t.bpm >= 120 ? 0.5 : 2)).toFixed(2)} BPM
          </button>
        )}
      </div>
      {keys.length > 0 && (
        <div>
          {keys.map((key, i) => (
            <button
              key={key}
              aria-pressed={filter === key}
              title={
                [
                  "−1 Camelot · Smooth drop",
                  "Exact key",
                  "+1 Camelot · Energy lift",
                  "Relative major or minor",
                ][i] + " · Shift-click for All Tracks"
              }
              onClick={(e) => {
                if (e.shiftKey) {
                  go("all");
                  setSearch("");
                  setFilters({ key });
                } else toggle(key);
              }}
            >
              {key}
              {i === 1 && <i />}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
const cueColor = (c) =>
  c.color ? "rgb(" + c.color.join(",") + ")" : "var(--accent)";
function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  return (
    [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
      .map((n) => String(n).padStart(2, "0"))
      .join(":") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}
function Ribbon({ t, addCue, active }) {
  const { audio, seek, setTab } = useApp();
  const cursor = useRef(null);
  const samples = useMemo(() => readWave(t.overview), [t.overview]);
  useEffect(() => {
    const a = audio.current;
    if (!a || !active || !t.duration) return;
    const update = () => {
      if (cursor.current)
        cursor.current.style.left = (100 * a.currentTime) / t.duration + "%";
    };
    update();
    a.addEventListener("timeupdate", update);
    a.addEventListener("seeked", update);
    return () => {
      a.removeEventListener("timeupdate", update);
      a.removeEventListener("seeked", update);
    };
  }, [audio, active, t.duration, t.id]);
  return (
    <section className="ribbon">
      {t.duration > 0 && (
        <div className="cue-wave">
          <button
            aria-label="Seek track"
            disabled={t.away}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              seek(
                t.duration * (e.detail ? (e.clientX - r.left) / r.width : 0.5),
                true,
                t,
              );
            }}
          >
            <svg viewBox="0 0 288 32" preserveAspectRatio="none" aria-hidden>
              {Array.from(samples, (s, i) => (
                <rect
                  key={i}
                  x={3 * i}
                  width="2"
                  y={16 - Math.max(0.5, 0.16 * s)}
                  height={Math.max(1, 0.32 * s)}
                />
              ))}
            </svg>
          </button>
          {t.cues.map((c, i) => (
            <button
              key={i}
              className="cue-tick"
              aria-label={"Jump to " + stamp(c.time)}
              title={c.name + " · " + stamp(c.time)}
              style={{
                left: (c.time / t.duration) * 100 + "%",
                "--tick": cueColor(c),
              }}
              onClick={() => seek(c.time, true, t)}
            />
          ))}
          {active && <i ref={cursor} />}
        </div>
      )}
      <div className="jump-chips">
        {t.cues.length ? (
          t.cues.slice(0, 4).map((c, i) => (
            <button
              key={i}
              title={stamp(c.time)}
              onClick={() => seek(c.time, true, t)}
            >
              {c.name || "Cue " + (i + 1)}
            </button>
          ))
        ) : (
          <>
            No cues yet
            <button disabled={!active} onClick={addCue}>
              + Drop cue at playhead
            </button>
          </>
        )}
        <Button
          icon={ArrowUpRight}
          size={14}
          label="Open cues"
          onClick={() => setTab("Cues")}
        />
      </div>
    </section>
  );
}
function tempoPair(a, b) {
  const { factor, shift } = tempoChange(a.bpm, b.bpm);
  return factor !== 1 && Math.abs(shift) <= 0.06;
}
function Candidate({ t, m, full }) {
  const { queueNext, select, setModal, toggle, playing, selected } = useApp();
  const { score, shift, delta } = match(t, m);
  const rel = neighbors(t.key).indexOf(m.key);
  const why =
    ["−1 key", "= key", "+1 key", "rel mode"][rel] ??
    (t.key && m.key ? "key change" : null);
  const pitch =
    shift == null
      ? null
      : (shift > 0 ? "+" : "") + +(100 * shift).toFixed(1) + "%";
  const preview = () => setModal({ type: "preview", a: t, b: m });
  return (
    <div
      className="mini candidate"
      data-track-id={m.id}
      tabIndex={0}
      draggable
      onDragStart={(e) => dragTracks(e, [m.id])}
      title={Number.isFinite(score) ? describe(t, m) : m.title}
      onClick={() => (full ? select(m) : preview())}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          preview();
        }
      }}
    >
      <button
        className="audition"
        aria-label={"Audition " + m.title}
        onClick={(e) => {
          e.stopPropagation();
          toggle(m);
        }}
      >
        <Art t={m} />
        {playing && selected?.id === m.id ? (
          <Pause size={14} />
        ) : (
          <Play size={14} />
        )}
      </button>
      <div className="candidate-info">
        <div>
          <strong title={m.title}>{m.title}</strong>
          <b>{m.key}</b>
          <em title="Classic match score">
            {Number.isFinite(score) ? score + "%" : "—"}
          </em>
        </div>
        <div>
          <span title={m.artist}>{m.artist}</span>
          <small
            data-tone={
              Math.abs(shift) > 0.03
                ? "stretch"
                : rel === 1
                  ? "exact"
                  : rel >= 0
                    ? "step"
                    : ""
            }
          >
            {[why, pitch, delta > 0 ? "+" + delta + " E" : null]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
      </div>
      <div className="match-actions" onClick={(e) => e.stopPropagation()}>
        <Button
          label={"Queue " + m.title + " next"}
          icon={Plus}
          size={14}
          onClick={() => queueNext([m.id])}
        />
        {full && <BasketButton t={m} size={14} />}
        <Button
          label={(full ? "Preview transition to " : "Hear mix with ") + m.title}
          icon={Play}
          size={13}
          onClick={preview}
        />
      </div>
    </div>
  );
}
function MixNext({ t, matches, filter }) {
  const { setTab } = useApp();
  const items = useMemo(
    () =>
      filter
        ? matches.filter((m) =>
            filter === "tempo" ? tempoPair(t, m) : m.key === filter,
          )
        : matches,
    [matches, t, filter],
  );
  const [limit, more] = useState(12);
  return (
    <section className="next-up quick-match">
      <div>
        <strong>Mix next</strong>
        <button onClick={() => setTab("Matches")}>
          All matches <ChevronRight size={12} />
        </button>
      </div>
      <div
        className="mix-list"
        role="region"
        aria-label="Mix next tracks"
        data-more={items.length > 4 ? "" : undefined}
        onScroll={(e) => {
          const el = e.currentTarget;
          const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
          if (end && items.length > limit) more(limit + 12);
          el.toggleAttribute(
            "data-more",
            items.length > 4 && (!end || items.length > limit),
          );
        }}
      >
        {items.slice(0, limit).map((m) => (
          <Candidate key={m.id} t={t} m={m} />
        ))}
        {!items.length && (
          <p className="minor">
            {filter
              ? "No matches for this filter."
              : "No other tracks available."}
          </p>
        )}
      </div>
    </section>
  );
}
function Footer({ t }) {
  const { library, go, setModal, notify } = useApp();
  const lists = useMemo(
    () =>
      library.lists.filter((l) =>
        l.flow
          ? l.flow.nodes.some((n) => n.id === t.id)
          : l.chapters.some((c) => c.ids.includes(t.id)),
      ),
    [library.lists, t.id],
  );
  return (
    <div className="inspector-foot">
      <div>
        {lists.length > 0 && "In:"}
        {lists.map((l) => (
          <button
            role="link"
            key={l.id}
            title={l.name}
            onClick={() => go(l.id)}
          >
            {l.name}
          </button>
        ))}
        <button
          title="Add to Set"
          onClick={() => setModal({ type: "add", ids: [t.id] })}
        >
          {lists.length ? "+" : "+ Add to Set"}
        </button>
      </div>
      <Button
        label={revealLabel}
        icon={FolderOpen}
        size={15}
        disabled={t.demo || t.away}
        onClick={() =>
          api("reveal", { id: t.id }).catch((e) => notify(e.message))
        }
      />
      <a
        aria-label="Search Beatport"
        title="Search Beatport"
        target={window.webkit?.messageHandlers?.save ? undefined : "_blank"}
        rel="noreferrer"
        href={
          "https://www.beatport.com/search?q=" +
          encodeURIComponent(t.artist + " " + t.title)
        }
      >
        <ExternalLink size={14} />
      </a>
    </div>
  );
}

function MatchList({ t, matches }) {
  const { trackIndex } = useApp();
  const [matchSearch, setMatchSearch] = useState("");
  const [matchLimit, setMatchLimit] = useState(12);
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState("rank");
  const visibleMatches = useMemo(() => {
    const terms = searchTerms(matchSearch);
    const items = matches.filter(
      (m) =>
        (!terms.length || matchesText(trackIndex.get(m.id).text, terms)) &&
        (filter === "All" ||
          (filter === "Same Key" && t.key && t.key === m.key) ||
          (filter === "Energy Boost" && m.energy > t.energy) ||
          (filter === "Half/Double BPM" && tempoPair(t, m))),
    );
    if (sort === "bpm") items.sort((a, b) => a.bpm - b.bpm);
    if (sort === "key")
      items.sort((a, b) =>
        String(a.key).localeCompare(String(b.key), undefined, {
          numeric: true,
        }),
      );
    return items;
  }, [matches, t, filter, sort, trackIndex, matchSearch]);
  return (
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

      <div className="match-filters">
        {["All", "Same Key", "Energy Boost", "Half/Double BPM"].map((v) => (
          <button
            key={v}
            aria-pressed={filter === v}
            onClick={() => {
              setFilter(v);
              setMatchLimit(12);
            }}
          >
            {v}
          </button>
        ))}
        <SelectMenu
          aria-label="Sort matches"
          value={sort}
          onValueChange={setSort}
        >
          <option value="rank">Best match</option>
          <option value="bpm">BPM</option>
          <option value="key">Key</option>
        </SelectMenu>
      </div>
      {visibleMatches.slice(0, matchLimit).map((m) => (
        <Candidate key={m.id} t={t} m={m} full />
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
  );
}
function CueList({ t, active, addCue }) {
  const { seek, edit, setModal, readOnly } = useApp();
  const patch = (cues) => edit([t.id], { cues });
  const grid = gridAt(t, 0);
  const suggestions =
    t.suggested ?? cuesFor(t.duration, t.bpm, t.phase, t.drop || undefined);
  return (
    <>
      <div className="cueControls">
        <Button icon={Plus} label="Add cue" disabled={!active} onClick={addCue}>
          Add cue at playhead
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
          <button title="Play from cue" onClick={() => seek(c.time, true, t)}>
            {stamp(c.time)}
          </button>
          <span
            className="cue-slot"
            title={
              c.type === 4 ? "Loop" : c.suggested ? "Suggested cue" : "Cue"
            }
            style={{
              "--cue": c.color ? "rgb(" + c.color.join(",") + ")" : undefined,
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
            onKeyDown={(e) => {
              if (e.key === "Enter") e.target.blur();
            }}
            onBlur={(e) => {
              const v = e.target.value;
              if (v !== c.name)
                patch(t.cues.map((x) => (x === c ? { ...x, name: v } : x)));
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
      {grid?.source === "Rekordbox" && <p className="minor">M · Memory cue</p>}
      {t.cueConflict && (
        <p className="minor">
          Compare local cue edits with the Rekordbox snapshot before export.
        </p>
      )}

      <p className="minor">
        {!t.cues.length
          ? "No cues yet"
          : t.cueConflict
            ? "Rekordbox XML · Review required"
            : t.edits?.includes("cues")
              ? "Rekordbox XML · Local cue edits"
              : t.rekordbox?.marks?.length
                ? "Rekordbox XML · Imported cues"
                : "Rekordbox XML · " + t.cues.length + " cues in library"}
      </p>
      {t.cues.length > 0 && (
        <Button
          disabled={readOnly || t.away}
          onClick={() =>
            setModal({ type: "export", name: t.title, ids: [t.id] })
          }
        >
          Export track with cues
        </Button>
      )}
    </>
  );
}
function Analysis({ t }) {
  const { edit } = useApp();
  if (t.demo)
    return <p className="minor">Audio analysis requires a local file.</p>;
  return (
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
        <dd>{t.detectedBpm ? t.detectedBpm.toFixed(2) + " BPM" : "Unknown"}</dd>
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
      {t.tempoVariable === false && t.detectedBpm > 0 && (
        <p className="minor">No tempo variation detected.</p>
      )}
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
  );
}
export function Inspector({ trigger }) {
  const {
    selected,
    byId,
    tracks,
    rows,
    setPanel,
    tab,
    setTab,
    select,
    edit,
    audio,
    theme,
    readOnly,
  } = useApp();
  const [pin, setPin] = useState(null);
  const [collapsed, collapse] = useState(false);
  const [filter, setFilter] = useState("");
  const present = useIsPresent(),
    reduced = useReducedMotion();
  const t = byId.get(pin) ?? selected;
  useEffect(() => {
    if (pin && !byId.has(pin)) setPin(null);
  }, [pin, byId]);
  const [colors, onLoad] = useArtworkPalette(t?.id);
  const matches = useRankedMatches(
    t,
    tracks,
    tab === "Overview" || tab === "Matches",
  );
  const index = useMemo(
    () => rows.findIndex((row) => row.id === t?.id),
    [rows, t?.id],
  );
  useEffect(() => setFilter(""), [t?.id]);
  if (!t) return null;
  const active = t.id === selected?.id;
  function step(dir) {
    const next = index < 0 ? 0 : (index + dir + rows.length) % rows.length;
    if (pin) setPin(rows[next].id);
    else select(rows[next], false, next);
  }
  function addCue() {
    if (!active || audio.current.dataset.id !== t.id || readOnly) return;
    edit([t.id], {
      cues: [
        ...t.cues,
        {
          name: "Cue " + (t.cues.length + 1),
          time: audio.current.currentTime,
          type: 0,
          num: -1,
        },
      ],
    });
  }
  return (
    <motion.aside
      id="track-details"
      aria-label="Track details"
      tabIndex={-1}
      inert={!present}
      className="inspector"
      style={{
        "--detail": theme.width + "px",
        "--inspector-ambient": colors[0] || "transparent",
      }}
      initial={{ "--closed": 1, opacity: 0 }}
      animate={{ "--closed": 0, opacity: 1 }}
      exit={{ "--closed": 1, opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.18, ease: [0.22, 0.8, 0.25, 1] }}
      onKeyDown={(e) => {
        if (
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.target.closest("input,textarea,[contenteditable],dialog")
        )
          return;
        if (/^[1-4]$/.test(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          setTab(tabs[+e.key - 1]);
        }
      }}
    >
      <ResizeHandle />
      <div className="track-utils">
        <Button
          icon={ChevronLeft}
          size={14}
          label="Previous track in view"
          disabled={!rows.length}
          onClick={() => step(-1)}
        />
        <span>
          {index < 0 ? "—" : index + 1}/{rows.length}
        </span>
        <Button
          icon={ChevronRight}
          size={14}
          label="Next track in view"
          disabled={!rows.length}
          onClick={() => step(1)}
        />
        <small>
          {t.demo
            ? "Sample"
            : [
                t.codec?.toUpperCase(),
                t.sampleRate && t.sampleRate / 1000 + " kHz",
              ]
                .filter(Boolean)
                .join(" · ")}
        </small>
        <Button
          icon={Pin}
          size={14}
          label="Pin Inspector"
          aria-pressed={!!pin}
          onClick={() => setPin(pin ? null : t.id)}
        />
        <Button
          icon={X}
          size={15}
          label="Close details"
          onClick={() => {
            setPanel(false);
            requestAnimationFrame(() =>
              trigger.current?.focus({ preventScroll: true }),
            );
          }}
        />
      </div>
      <div className="track-tabs">
        {tabs.map((x) => (
          <button
            key={x}
            aria-label={x}
            aria-pressed={tab === x}
            onClick={() => setTab(x)}
          >
            {x}
            {x === "Cues" && t.cues.length > 0 && (
              <small>{t.cues.length}</small>
            )}
          </button>
        ))}
      </div>
      {tab !== "Overview" && (
        <button
          className="track-compact"
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          <Art key={t.id} t={t} onLoad={onLoad} />
          <strong>{t.title}</strong>
          <span>
            {[t.bpm && t.bpm + " BPM", t.key].filter(Boolean).join(" · ")}
          </span>
          <ChevronDown size={12} />
        </button>
      )}
      <div className="details" key={t.id + tab}>
        {tab === "Overview" ? (
          <>
            <Hero t={t} colors={colors} onLoad={onLoad} />
            <Harmonic t={t} filter={filter} setFilter={setFilter} />
            <Ribbon
              t={t}
              active={active && !readOnly && !t.away}
              addCue={addCue}
            />
            <MixNext key={filter} t={t} matches={matches} filter={filter} />
            {t.notes && <p className="notes">{t.notes}</p>}
            {t.away && <p className="minor">Add the file to play it.</p>}
            {t.tempoVariable && <p className="minor">Variable tempo</p>}
            {t.estimatedGenre && <p className="minor">Estimated genre</p>}
          </>
        ) : tab === "Analysis" ? (
          <Analysis t={t} />
        ) : tab === "Cues" ? (
          <CueList
            t={t}
            active={active && !readOnly && !t.away}
            addCue={addCue}
          />
        ) : (
          <MatchList t={t} matches={matches} />
        )}
      </div>
      <Footer t={t} />
    </motion.aside>
  );
}
