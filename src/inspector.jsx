import { useState, useMemo, useRef, useEffect } from "react";
import { motion, useReducedMotion, useIsPresent } from "motion/react";
import {
  Pencil,
  Pin,
  ChevronRight,
  ChevronLeft,
  ExternalLink,
  FolderOpen,
  ArrowUpRight,
  Pause,
  Play,
  Plus,
  Search,
  X,
  ChevronDown,
  Check,
  Layers,
  Link2,
} from "lucide-react";
import { Art } from "./art";
import { useArtworkPalette } from "./artwork-palette";
import {
  useApp,
  Button,
  Fav,
  dragTracks,
  time,
  Empty,
  api,
  revealLabel,
} from "./common";
import { note, describe, match } from "./music.mjs";
import { MatchRulesSwitch, useRankedMatches } from "./match-rules";
import { tempoChange } from "./grid.mjs";
import { addToFlow, remove as removeFlowNodes, withFlow } from "./flow.mjs";
import { matchesText, searchTerms } from "./track-search.mjs";
import { AudioMeasurements, CatalogCheck } from "./audio-profile";
import { readWave } from "./waveform";
import { SelectMenu } from "./select-menu";
import { CuePanel } from "./cue-panel";
import { useCueTools } from "./cue-tools";
import {
  assignSlots,
  cueCss,
  cueLabel,
  cueRgb,
  hotCues,
  inkOn,
  slotLetter,
  isHot,
} from "./cue-standards.mjs";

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

function Hero({ t, onLoad }) {
  const { setModal, filterLibrary } = useApp();
  return (
    <section className="track-hero">
      <div className="hero-identity">
        <InspectorArtwork track={t} onLoad={onLoad} />
        <div className="hero-copy">
          <div className="hero-title">
            <strong title={t.title}>{t.title}</strong>
            <Button icon={Pencil} size={14} label="Edit track" onClick={() => setModal({ type: "edit", t })} />
            <Fav t={t} />
          </div>
          <button className="artist-filter" title={"Show tracks by " + t.artist} onClick={() => {
            filterLibrary({ artist: t.artist });
          }}>{t.artist}</button>
          <QuickTags t={t} />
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
        <div className="hero-meters">
          <Meter t={t} field="energy" label="ENG" />
          <Meter t={t} field="dance" label="DNC" />
        </div>
      </div>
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
  const { filterLibrary, finder, openFinder, list } = useApp();
  const keys = neighbors(t.key);
  function toggle(k) {
    if (!finder) return setFilter(k === filter ? "" : k);
    openFinder();
    const chapter = list.chapters.findIndex(c => c.ids.includes(t.id));
    const reference = chapter < 0 ? {} : { chapter, afterId: t.id };
    finder.visit(k === "tempo"
      ? { ...reference, scope: "tempo" }
      : { ...reference, scope: "all", filters: { ...finder.filters, key: k } });
  }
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
                  filterLibrary({ key });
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
function Ribbon({ t, active }) {
  const { audio, seek, setTab, look, macTransport } = useApp();
  const tools = useCueTools();
  const mode = look.cueColors === "cdj" ? "cdj" : "colorful";
  const cues = useMemo(() => assignSlots(t.cues ?? []), [t.cues]);
  const chips = useMemo(() => {
    const hot = hotCues(cues);
    return (hot.length ? hot : cues).slice(0, 4);
  }, [cues]);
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
  }, [audio, active, t.duration, t.id, macTransport]);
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
          {cues.map((c, i) => (
            <button
              key={i}
              className="cue-tick"
              data-kind={isHot(c) ? "hot" : "memory"}
              aria-label={"Jump to " + cueLabel(c) + " at " + stamp(c.time)}
              title={cueLabel(c) + " · " + stamp(c.time)}
              style={{
                left: (c.time / t.duration) * 100 + "%",
                "--tick": cueCss(c, mode),
              }}
              onClick={() => seek(c.time, true, t)}
            />
          ))}
          {active && <i ref={cursor} />}
        </div>
      )}
      <div className="jump-chips">
        {chips.length ? (
          chips.map((c, i) => (
            <button
              key={i}
              title={cueLabel(c) + " · " + stamp(c.time)}
              style={{
                "--tick": cueCss(c, mode),
                "--tick-ink": inkOn(cueRgb(c, mode)),
              }}
              onClick={() => seek(c.time, true, t)}
            >
              {isHot(c) && <b className="chip-letter">{slotLetter(c.num)}</b>}
              {c.name || (isHot(c) ? "Hot cue" : "Memory cue")}
            </button>
          ))
        ) : (
          <>
            No cues yet
            <button disabled={!active} onClick={() => tools.addCue(t)}>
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
    ["−1 key", "Same key", "+1 key", m.key?.endsWith("A") ? "Rel minor" : "Rel major"][rel] ??
    (t.key && m.key ? "key change" : null);
  const pitch =
    shift == null
      ? null
      : (shift > 0 ? "+" : "") + +(100 * shift).toFixed(1) + "%";
  const unavailable = m.offline || m.away;
  const preview = () => setModal({ type: "preview", a: t, b: m });
  return (
    <div
      className="mini candidate"
      data-track-id={m.id}
      tabIndex={0}
      draggable
      onDragStart={(e) => dragTracks(e, [m.id])}
      title={Number.isFinite(score) ? describe(t, m) : m.title}
      aria-label={(full ? "Select " : "Preview transition to ") + m.title}
      onClick={() => (full ? select(m) : preview())}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          if (full) select(m);
          else preview();
        }
      }}
    >
      <Art t={m} />
      <div className="candidate-info">
        <div>
          <strong title={m.title}>{m.title}</strong>
          <b>{m.key}</b>
          <span className="match-strength" title={Number.isFinite(score) ? "Classic match " + score + "%" : "Match strength unavailable"}>
            {[1, 2, 3].map((level) => <i key={level} data-lit={score >= level * 25 || undefined} />)}
          </span>
        </div>
        <div>
          <span title={m.artist}>{unavailable ? "Audio unavailable · " : ""}{m.artist}</span>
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
        <Button label={"Audition " + m.title} icon={playing && selected?.id === m.id ? Pause : Play}
          disabled={unavailable} size={13} onClick={() => toggle(m)} />
        <Button label={(full ? "Preview transition to " : "Hear mix with ") + m.title}
          icon={Link2} size={13} onClick={preview} />
        <Button label={"Queue " + m.title + " next"} disabled={unavailable}
          icon={Plus} size={14} onClick={() => queueNext([m.id])} />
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
  return (
    <section className="next-up quick-match" aria-label="Mix next">
      <div className="match-section-title">
        <strong>Mix next</strong>
        <button type="button" onClick={() => setTab("Matches")}>
          All matches ({items.length})
        </button>
      </div>
      <div className="match-results" role="region" aria-label="Mix next tracks">
        {items.slice(0, 3).map((m) => <Candidate key={m.id} t={t} m={m} />)}
        {!items.length && <p className="minor">
          {filter ? "No matches for this filter." : "Import more tracks to find matches."}
        </p>}
      </div>
    </section>
  );
}
function Footer({ t }) {
  const { library, saveList, notify, relocateTrack, readOnly, go } = useApp();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const addButton = useRef(null);
  const editor = useRef(null);
  useEffect(() => {
    if (open) editor.current?.focus();
  }, [open]);
  const lists = library.lists;
  const hasTrack = (list) => list.flow
    ? list.flow.nodes.some((node) => node.id === t.id)
    : list.chapters.some((chapter) => chapter.ids.includes(t.id));
  const memberships = lists.filter(hasTrack);
  const close = () => {
    setOpen(false);
    addButton.current?.focus();
  };
  async function save(next, creating = false) {
    if (busy || readOnly) return;
    setBusy(true);
    setError("");
    try {
      await saveList(next);
      if (creating) setName("");
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }
  function toggle(list, member) {
    if (list.flow) {
      const flow = member
        ? removeFlowNodes(list.flow, list.flow.nodes.filter((node) => node.id === t.id).map((node) => node.key))
        : addToFlow(list.flow, [t.id]);
      return save(withFlow(list, flow));
    }
    const chapters = list.chapters.map((chapter, index) => ({
      ...chapter,
      ids: member ? chapter.ids.filter((id) => id !== t.id)
        : index === 0 ? [...chapter.ids, t.id] : chapter.ids,
    }));
    if (member && list.canvas) {
      chapters.forEach((chapter, index) => {
        const before = list.chapters[index];
        if (Array.isArray(before.slots)) chapter.slots = before.slots.filter((_, position) => before.ids[position] !== t.id);
      });
    }
    return save({ ...list, chapters });
  }
  return (
    <div className="inspector-foot" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      {open && <section className="membership-editor" ref={editor} tabIndex={-1} aria-label="Track sets and playlists">
        <header>
          <strong title={t.title}>Sets for “{t.title}”</strong>
          <Button icon={X} label="Close sets" onClick={close} />
        </header>
        <div className="membership-options">
          {lists.map((list) => {
            const member = hasTrack(list);
            return <button key={list.id} type="button" aria-pressed={member}
              title={member ? "Remove from " + list.name : "Add to " + list.name}
              disabled={busy || readOnly} onClick={() => toggle(list, member)}>
              <span>{list.name}</span>{member ? <Check size={13} /> : <Plus size={13} />}
            </button>;
          })}
          {!lists.length && <p>No sets or playlists yet.</p>}
        </div>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          void save({ id: crypto.randomUUID(), name: name.trim(), kind: "set",
            chapters: [{ name: "Opening", ids: [t.id], target: 0 }] }, true);
        }}>
          <input aria-label="New set name" placeholder="New set name…" maxLength={300}
            value={name} onChange={(event) => setName(event.target.value)} disabled={readOnly || busy} />
          <button type="submit" className="btn primary" disabled={!name.trim() || busy || readOnly}>Create</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </section>}
      <div className="membership-summary">
        <Layers size={12} aria-hidden="true" />
        <strong>In {memberships.length}</strong>
        {!!memberships.length && <span className="membership-names" title={memberships.map((list) => list.name).join(" · ")}>
          {memberships.map((list, index) => <span key={list.id}>
            {index > 0 && " · "}
            <button type="button" role="link" onClick={() => { close(); go(list.id); }}>{list.name}</button>
          </span>)}
        </span>}
        <button type="button" aria-label={open ? "Done editing sets" : "Edit sets"} aria-expanded={open}
          onClick={() => open ? close() : setOpen(true)}>{open ? "Done" : "Edit"}</button>
      </div>
      <div className="membership-actions">
        <button ref={addButton} type="button" className="btn primary membership-add" aria-expanded={open}
          onClick={() => open ? close() : setOpen(true)}>
          {open ? "Close sets" : "Add to set"}<span aria-hidden="true">{open ? <Check size={15} /> : <Plus size={15} />}</span>
        </button>
        {t.offline && library.picker && <Button icon={FolderOpen} label="Relocate audio file"
          onClick={() => relocateTrack(t)} />}
        {!t.demo && !t.away && !t.offline && <Button icon={FolderOpen} label={revealLabel}
          onClick={() => api("reveal", { id: t.id }).catch((error) => notify(error.message))} />}
        <a aria-label="Search Beatport" title="Search Beatport"
          target={window.webkit?.messageHandlers?.save ? undefined : "_blank"} rel="noreferrer"
          href={"https://www.beatport.com/search?q=" + encodeURIComponent(t.artist + " " + t.title)}>
          <ExternalLink size={14} />
        </a>
      </div>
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
        (!terms.length || matchesText(trackIndex.get(m.id)?.text ?? "", terms)) &&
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
    <section className="matches-workspace" aria-label="Transition matches">
      <div className="match-controls">
        <div className="match-reference">
          <Art t={t} />
          <div>
            <strong title={t.title}>{t.title}</strong>
            <small>{[t.bpm > 0 && t.bpm + " BPM", t.key].filter(Boolean).join(" · ")}</small>
          </div>
          <MatchRulesSwitch standard />
        </div>
        <div className="match-search-row">
          <div className="pick-search match-search">
            <Search size={15} aria-hidden="true" />
            <input type="search" aria-label="Search transition matches" placeholder="Track, key, BPM…"
              value={matchSearch} onChange={(e) => { setMatchSearch(e.target.value); setMatchLimit(12); }} />
            {matchSearch && <Button icon={X} size={14} label="Clear match search"
              onClick={() => { setMatchSearch(""); setMatchLimit(12); }} />}
          </div>
          <SelectMenu aria-label="Sort matches" value={sort} onValueChange={setSort}>
            <option value="rank">Best fit</option>
            <option value="bpm">BPM</option>
            <option value="key">Key</option>
          </SelectMenu>
        </div>
        <div className="match-filter-row">
          <div className="match-filters" role="group" aria-label="Filter matches">
            {[["All", "All"], ["Same Key", "Key"], ["Energy Boost", "+Energy"], ["Half/Double BPM", "½ / 2×"]].map(([key, label]) => (
              <button key={key} aria-label={key} aria-pressed={filter === key} onClick={() => {
                setFilter(key);
                setMatchLimit(12);
              }}>{label}</button>
            ))}
          </div>
          <span className="match-count" role="status" title={visibleMatches.length + " matching tracks"}>
            {Math.min(visibleMatches.length, matchLimit)} shown
          </span>
        </div>
      </div>
      <div className="match-results">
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
      </div>
    </section>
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
    finder,
    openFinder,
    selected,
    checks,
    setChecks,
    setModal,
    queueNext,
    addToBasket,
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
    !finder && checks.length < 2 && (tab === "Overview" || tab === "Matches"),
  );
  const index = useMemo(
    () => rows.findIndex((row) => row.id === t?.id),
    [rows, t?.id],
  );
  useEffect(() => setFilter(""), [t?.id]);
  if (checks.length > 1) return (
    <aside id="track-details" aria-label="Track details" className="inspector" style={{ "--detail": theme.width + "px" }}>
      <ResizeHandle />
      <div className="track-utils">
        <strong>{checks.length} tracks selected</strong>
        <Button icon={X} label="Close details" onClick={() => setPanel(false)} />
      </div>
      <div className="details batch-inspector">
        <Button onClick={() => queueNext(checks)}>Play next</Button>
        <Button icon={Plus} onClick={(event) => setModal({ type: "add", anchor: event.currentTarget, ids: checks })}>Add to set</Button>
        <Button onClick={() => addToBasket(checks)}>Add to basket</Button>
        <Button onClick={() => setChecks([])}>Clear selection</Button>
      </div>
    </aside>
  );
  if (!t) return null;
  const active = t.id === selected?.id;
  function step(dir) {
    const next = index < 0 ? 0 : (index + dir + rows.length) % rows.length;
    if (pin) setPin(rows[next].id);
    else select(rows[next], false, next);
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
        <small className="inspector-file">
          {t.demo
            ? "Sample"
            : [
                t.codec?.toUpperCase(),
                t.sampleRate && t.sampleRate / 1000 + " kHz",
              ]
                .filter(Boolean)
                .join(" · ")}
        </small>
        <small className="inspector-tempo">{[t.bpm > 0 && t.bpm + " BPM", t.key].filter(Boolean).join(" · ")}</small>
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
            aria-label={finder && x === "Matches" ? "Return to track search" : x}
            aria-pressed={tab === x}
            onClick={() => finder && x === "Matches" ? openFinder() : setTab(x)}
          >
            {x === "Analysis" ? "Data" : finder && x === "Matches" ? "Search" : x}
            {x === "Cues" && t.cues.length > 0 && (
              <small>{t.cues.length}</small>
            )}
          </button>
        ))}
      </div>
      {tab !== "Overview" && tab !== "Matches" && (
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
            <Hero t={t} onLoad={onLoad} />
            {!finder && <MixNext key={filter} t={t} matches={matches} filter={filter} />}
            <details className="overview-tools">
              <summary>Harmonic and cue tools</summary>
              <Harmonic t={t} filter={filter} setFilter={setFilter} />
              <Ribbon t={t} active={active && !readOnly && !t.away && !t.offline} />
            </details>
            {t.notes && <p className="notes">{t.notes}</p>}
            {t.away && <p className="minor">Add the file to play it.</p>}
            {t.offline && <p className="minor">Audio is offline. Reconnect the drive or locate the file.</p>}
            {t.tempoVariable && <p className="minor">Variable tempo</p>}
            {t.estimatedGenre && <p className="minor">Estimated genre</p>}
          </>
        ) : tab === "Analysis" ? (
          <Analysis t={t} />
        ) : tab === "Cues" ? (
          <CuePanel t={t} active={active && !readOnly && !t.away && !t.offline} />
        ) : (
          <MatchList t={t} matches={matches} />
        )}
      </div>
      <Footer key={t.id} t={t} />
    </motion.aside>
  );
}
