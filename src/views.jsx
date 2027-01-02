import { createPortal } from "react-dom";
import { SelectMenu } from "./select-menu";
import { useState, useRef, useEffect, useMemo, useLayoutEffect } from "react";
import { beatGrid } from "./beatgrid.mjs";
import { assignSlots, cueCss, isHot, isLoop } from "./cue-standards.mjs";
import {
  BookmarkCheck,
  Download,
  Pencil,
  ChevronRight,
  Star,
  Columns3,
} from "lucide-react";
import {
  Plus,
  Play,
  Pause,
  Check,
  MoreHorizontal,
  AudioLines,
  GripVertical,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  X,
} from "./brand/icons";
import {
  useApp,
  Button,
  KeyTag,
  Fav,
  BasketButton,
  dragTracks,
  droppedTracks,
  hasTracks,
  noteDrop,
  sequenceFrom,
  useTouchReorder,
  Track,
  Empty,
  time,
  total,
} from "./common";
import { Art } from "./art";
import { useSize } from "./explore-ui";
import { onePerSong } from "./copies.mjs";
import { match, describe, harmony } from "./music.mjs";
import { TrackPicker } from "./track-picker";
import { WaveBars, lightWaveform } from "./waveform";
const signalWidth = 288;
const strongMatch = 85;

function VinylPlayhead({ track, scale }) {
  const { audio, macTransport } = useApp();
  const [position, setPosition] = useState(0);
  useEffect(() => {
    const player = audio.current;
    const update = () =>
      setPosition(player.dataset.id === track.id ? player.currentTime : 0);
    update();
    player.addEventListener("timeupdate", update);
    player.addEventListener("emptied", update);
    return () => {
      player.removeEventListener("timeupdate", update);
      player.removeEventListener("emptied", update);
    };
  }, [audio, track.id, macTransport]);
  return position > 0 ? (
    <line
      className="signal-playhead"
      x1={position * scale}
      x2={position * scale}
      y2={28}
    />
  ) : null;
}

function Signal({ t, vinyl = false, libraryTable = false }) {
  const { seek, selected, look, requestWaveform } = useApp();
  const ref = useRef();
  const hoverTime = useRef(null);
  const cueMode = look.cueColors === "cdj" ? "cdj" : "colorful";
  const cues = useMemo(() => assignSlots(t.cues ?? []), [t.cues]);
  useEffect(() => {
    if (!ref.current || t.rgbOverview || !t.path || t.away) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) requestWaveform(t);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [t.id, t.path, t.rgbOverview, t.away, requestWaveform]);
  const scale = t.duration ? signalWidth / t.duration : 0;
  function position(event) {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
  }
  return (
    <button
      ref={ref}
      className={vinyl ? "vinyl-signal" : "col-signal"}
      type="button"
      title="Play from waveform"
      aria-label={"Seek in " + t.title}
      onClick={(e) => {
        e.stopPropagation();
        seek(e.detail ? position(e) * t.duration : 0, true, t);
      }}
      onPointerMove={libraryTable && t.duration > 0 ? (event) => {
        if (event.pointerType === "touch") return;
        const offset = position(event);
        event.currentTarget.style.setProperty("--hover-position", offset * 100 + "%");
        hoverTime.current.textContent = time(offset * t.duration);
      } : undefined}
    >
      <svg
        viewBox={`0 0 ${signalWidth} 28`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {vinyl && (
          <>
            <line x2={signalWidth} y1={14} y2={14} className="signal-center" />
            {cues.map((cue, i) =>
              isLoop(cue) ? (
                <rect
                  key={i}
                  className="signal-loop"
                  x={cue.time * scale}
                  width={(cue.end - cue.time) * scale}
                  height={28}
                  style={{ fill: cueCss(cue, cueMode) }}
                />
              ) : null,
            )}
          </>
        )}
        {libraryTable && <line x2={signalWidth} y1={14} y2={14} className="signal-center" />}
        <WaveBars colors={t.rgbOverview} levels={t.rgbOverview ? undefined : t.overview}
          width={signalWidth} height={28} light={lightWaveform(look.style)} mode={look.waveform} />
        {cues.map((c, i) => (
          <line
            key={i}
            className={isHot(c) ? "signal-cue hot" : "signal-cue"}
            x1={c.time * scale}
            x2={c.time * scale}
            y1={isHot(c) ? 0 : 14}
            y2={28}
            stroke={cueCss(c, cueMode)}
            strokeWidth={isHot(c) ? 2 : 1.5}
          />
        ))}
        {(vinyl || libraryTable) && selected?.id === t.id && (
          <VinylPlayhead key={t.id} track={t} scale={scale} />
        )}
      </svg>
      {libraryTable && (
        <span className="track-wave-hover" aria-hidden="true">
          <span ref={hoverTime} />
        </span>
      )}
    </button>
  );
}

function VinylTelemetry({ track }) {
  const energy = Math.round(track.energy / 2);
  return (
    <div className="vinyl-telemetry">
      <div className="vinyl-wave">
        <Signal t={track} vinyl />
        <span>{time(track.duration)}</span>
      </div>
      <div className="vinyl-sound">
        <span title={track.genre}>{track.genre || "Unknown genre"}</span>
      </div>
      <div className="vinyl-energy" title={track.energy > 0 ? "Energy " + track.energy + " / 10" : "Energy unavailable"}>
        <div className="meter-leds" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <i key={index} className={index < energy ? "lit" : ""} />
          ))}
        </div>
        <strong>{track.energy > 0 ? "E" + track.energy : "—"}</strong>
      </div>
    </div>
  );
}

// Harmony depends only on the two keys, so bucket the library by key once per library revision.
const keyBuckets = new WeakMap();
function bucketsFor(tracks) {
  let buckets = keyBuckets.get(tracks);
  if (!buckets) {
    buckets = new Map();
    for (const t of tracks) {
      const k = t.key || "";
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(t);
    }
    keyBuckets.set(tracks, buckets);
  }
  return buckets;
}
// Every other match term is at most 1 and carries 0.66 of the weight. A key bucket that cannot
// reach the strong score even with perfect tempo, energy and texture is skipped without scoring.
function strongMatches(track, tracks) {
  const found = [];
  for (const [k, group] of bucketsFor(tracks)) {
    if (100 * (0.34 * harmony(track.key, k)[0] + 0.66) < strongMatch - 0.5) continue;
    for (const candidate of group)
      if (candidate.id !== track.id && match(track, candidate).score >= strongMatch) found.push(candidate);
  }
  return found;
}
function VinylMeta({ track }) {
  const { tracks, songOf } = useApp();
  // Count each song once, as the suggestions do.
  const matches = useMemo(
    () => onePerSong(strongMatches(track, tracks), songOf, [track.id]).length,
    [tracks, track, songOf],
  );
  return (
    <div className="cover-meta">
      <span>{track.bpm ? track.bpm + " BPM" : "— BPM"}</span>
      <KeyTag t={track} />
      {matches > 0 && (
        <span
          className="cover-matches"
          title={`Matches with a score of ${strongMatch} or higher`}
        >
          {matches.toLocaleString()} {matches === 1 ? "match" : "matches"}
        </span>
      )}
    </div>
  );
}

// One column model for every track table. `min` is the narrowest useful width in px; `grow` shares
// the free space. When the table is too narrow, columns with a `drop` rank leave first (1 first),
// so the table never scrolls sideways. Title, BPM and Key always stay.
const trackColumns = [
  { field: "title", label: "Title", min: 152, grow: 2, sortable: true },
  { field: "signal", label: "Waveform", min: 96, grow: 1.6, drop: 5 },
  { field: "bpm", label: "BPM", min: 40, sortable: true },
  { field: "key", label: "Key", min: 40, sortable: true },
  { field: "duration", label: "Duration", min: 56, sortable: true, drop: 6 },
  { field: "genre", label: "Genre", min: 72, grow: 1, sortable: true, optional: true, drop: 2 },
  { field: "energy", label: "Energy", min: 56, sortable: true, optional: true, drop: 4 },
  { field: "rating", label: "Rating", min: 70, sortable: true, optional: true, drop: 3 },
  { field: "bitrate", label: "Bitrate", min: 52, sortable: true, optional: true, drop: 1 },
];
// Keep in step with --tt-index, --tt-actions, --tt-gap and --tt-edge in track-table.css.
const trackTable = { index: 32, actions: 76, gap: 12, edge: 12, titleRoom: 48 };

const optionalTrackColumns = trackColumns.filter(({ optional }) => optional);

// The columns that fit in `width`, after the user's own choices.
function fitTrackColumns(hidden, width) {
  const shown = trackColumns.filter(({ field }) => !hidden.includes(field));
  // Keep some room for titles before optional columns: a title is worth more than a bitrate.
  const need = (columns) => trackTable.index + trackTable.actions + 2 * trackTable.edge + trackTable.titleRoom +
    (columns.length + 1) * trackTable.gap + columns.reduce((sum, { min }) => sum + min, 0);
  const squeezed = [];
  while (width > 0 && need(shown) > width) {
    const next = shown.filter(({ drop }) => drop).sort((a, b) => a.drop - b.drop)[0];
    if (!next) break;
    shown.splice(shown.indexOf(next), 1);
    squeezed.push(next.field);
  }
  return { shown, squeezed };
}

function displayArtist(artist) {
  if (!artist || /\p{Ll}/u.test(artist)) return artist;
  return artist.toLocaleLowerCase().replace(/(^|[^\p{L}\p{M}’'])(\p{L})/gu,
    (_, prefix, initial) => prefix + initial.toLocaleUpperCase());
}

function TrackColumns({ hidden, squeezed, update }) {
  const menu = useRef(null);
  useEffect(() => {
    function dismiss(event) {
      if (!menu.current.contains(event.target)) menu.current.open = false;
    }
    function escape(event) {
      if (event.key !== "Escape" || !menu.current.open) return;
      event.stopPropagation();
      menu.current.open = false;
      menu.current.querySelector("summary").focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape, true);
    };
  }, []);
  return (
    <details ref={menu} className="track-columns">
      <summary title="Columns" aria-label="Columns"><Columns3 size={14} aria-hidden="true" /></summary>
      <fieldset className="track-column-options" aria-label="Optional track columns">
        <legend>Columns</legend>
        {optionalTrackColumns.map(({ field, label }) => (
          <label key={field}>
            <input type="checkbox" checked={!hidden.includes(field)}
              onChange={() => update(hidden.includes(field)
                ? hidden.filter((column) => column !== field)
                : [...hidden, field])} />
            <span className="track-checkbox" aria-hidden="true"><Check size={11} /></span>
            <span>{label}</span>
            {squeezed.includes(field) && !hidden.includes(field) &&
              <small title="Make the window wider to show this column">No space</small>}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

function TrackRating({ track }) {
  const { edit, notify, readOnly } = useApp();
  const rating = Math.min(5, Math.max(0, Math.round(track.rating || 0)));
  const save = (value) => {
    if (value !== rating) void edit([track.id], { rating: value }).catch((error) => notify(error.message));
  };
  return (
    <span className="col-rating track-rating" role="slider" tabIndex={readOnly ? -1 : 0}
      aria-label={"Rating for " + track.title} aria-valuemin={0} aria-valuemax={5}
      aria-valuenow={rating} aria-valuetext={rating ? rating + " of 5 stars" : "Unrated"}
      aria-readonly={readOnly || undefined}
      onClick={(event) => {
        event.stopPropagation();
        if (readOnly) return;
        const value = Number(event.target.closest("[data-star]")?.dataset.star);
        if (value) save(value === rating ? 0 : value);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onDragStart={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (readOnly || event.altKey || event.metaKey || event.ctrlKey) return;
        const next = {
          ArrowRight: rating + 1, ArrowUp: rating + 1,
          ArrowLeft: rating - 1, ArrowDown: rating - 1,
          Home: 0, End: 5, Delete: 0, Backspace: 0,
        }[event.key];
        const value = /^[0-5]$/.test(event.key) ? Number(event.key) : next;
        if (value === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        save(Math.min(5, Math.max(0, value)));
      }}>
      {[1, 2, 3, 4, 5].map((value) => <span key={value} data-star={value} data-filled={value <= rating || undefined}
        aria-hidden="true"><Star size={12} /></span>)}
    </span>
  );
}

export function Rows({ rows }) {
  const {
    look,
    select,
    selected,
    playing,
    setPanel,
    hiddenTrackColumns,
    setHiddenTrackColumns,
    openTrackMenu,
    setModal,
    toggle,
    sorting,
    sortBy,
    checks,
    layout,
    terms,
    filters,
    setChecks,
  } = useApp();
  const [ref, { width, height }] = useSize(),
    [top, setTop] = useState(0);
  const grid = layout === "grid",
    dense = layout === "dense";
  const allTracks = !grid;
  // Every track table (All Tracks, Favorites, Recently Added and linked lists) shares one layout.
  const libraryTable = allTracks;
  const { shown: visibleColumns, squeezed } = useMemo(
    () => fitTrackColumns(hiddenTrackColumns, libraryTable ? width : 0),
    [hiddenTrackColumns, libraryTable, width]);
  const columnStyle = libraryTable ? {
    "--track-columns": [trackTable.index + "px", ...visibleColumns.map(({ min, grow }) => grow
      ? `minmax(${min}px, ${grow}fr)` : min + "px"), trackTable.actions + "px"].join(" "),
  } : undefined;
  const showColumn = (field) => visibleColumns.some((column) => column.field === field);
  const [tooltip, setTooltip] = useState(null);
  const [touch, setTouch] = useState(
    () => matchMedia("(pointer: coarse)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(pointer: coarse)");
    const update = () => setTouch(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const sleeves = grid && ["srava", "srava-light"].includes(look.style);
  const gap = grid ? (sleeves ? 10 : 16) : 0;
  // A vinyl card needs room for the waveform and the transport controls.
  const columns = grid ? Math.max(1, Math.floor((width + gap) / ((sleeves ? 202 : 272) + gap))) : 1;
  // Keep the virtual row height in sync with the square artwork and the controls.
  const sleeveSize = Math.max(0, Math.floor((width + gap) / columns) - gap - 12);
  const size = sleeves ? sleeveSize + 118 + gap
    : grid ? 264 + gap
    : dense ? (touch ? 48 : libraryTable ? 36 : 40)
    : libraryTable ? 52 : 56;
  const anchor = useRef(null);
  const focusSelectedRow = useRef(false);
  const scrolled = useRef(0);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
    scrolled.current = 0;
    setTop(0);
    setTooltip(null);
    anchor.current = null;
  }, [sorting, terms, filters]);
  // Preserve the top track when the gallery reflows after a resize or panel toggle.
  const lastColumns = useRef(columns);
  useLayoutEffect(() => {
    const current = ref.current;
    if (current && lastColumns.current !== columns) {
      const index = Math.floor(current.scrollTop / size) * lastColumns.current;
      current.scrollTop = Math.floor(index / columns) * size;
      scrolled.current = current.scrollTop;
      setTop(current.scrollTop);
    }
    lastColumns.current = columns;
  }, [columns, size, ref]);
  const offset = Math.max(0, Math.floor(top / size) - 5) * columns;
  const count = Math.max(24, (Math.ceil(height / size) + 11) * columns);
  const checked = new Set(checks);
  const hasActiveRow = libraryTable && rows.includes(selected);
  // Keep the selection in view without reading layout: the scroll position and size are already tracked, and the
  // padding is read once per size. A forced layout here cost ~30 ms per arrow key on large libraries.
  const padding = useRef(null);
  useEffect(() => {
    padding.current = null;
  }, [height]);
  useEffect(() => {
    const i = rows.indexOf(selected);
    const el = ref.current;
    if (i < 0 || !el) return;
    const y = Math.floor(i / columns) * size;
    if (padding.current === null) padding.current = parseFloat(getComputedStyle(el).paddingTop) || 0;
    const visibleHeight = height + padding.current - 36;
    const at = scrolled.current;
    if (y < at || y + size > at + visibleHeight) el.scrollTop = Math.max(0, y - size * 2);
  }, [selected?.id]);
  useLayoutEffect(() => {
    const table = ref.current;
    const row = table?.querySelector(".trackrow.selected");
    if (libraryTable && focusSelectedRow.current && row) {
      focusSelectedRow.current = false;
      row.focus({ preventScroll: true });
    }
  }, [libraryTable, selected?.id, offset, ref]);
  function choose(e, i, t) {
    const start = anchor.current ?? rows.indexOf(selected);
    if (e.shiftKey && start >= 0) {
      const from = Math.min(i, start),
        to = Math.max(i, start);
      setChecks([
        ...new Set([...checks, ...rows.slice(from, to + 1).map((t) => t.id)]),
      ]);
    } else {
      anchor.current = i;
      if (e.metaKey || e.ctrlKey || checks.length) check(t.id);
      else select(t, false, i);
    }
  }
  function check(id) {
    setChecks(
      checked.has(id) ? checks.filter((x) => x !== id) : checks.concat(id),
    );
  }
  function showTooltip(event) {
    const label = event.target.closest("[data-truncate]");
    if (event.pointerType === "touch" || !label || label.scrollWidth <= label.clientWidth) return;
    const box = label.getBoundingClientRect();
    const above = box.bottom > window.innerHeight - 64;
    setTooltip({
      text: label.textContent,
      above,
      top: above ? box.top - 5 : box.bottom + 5,
      left: Math.max(8, Math.min(box.left, window.innerWidth - 348)),
    });
  }
  function hideTooltip(event) {
    if (event.target.closest("[data-truncate]")) setTooltip(null);
  }
  return (
    <div
      className={"table " + layout + (allTracks ? " all-tracks" : "") +
        (libraryTable ? " track-library-table" : "")}
      style={columnStyle}
      role="region"
      aria-label={grid ? "Track gallery" : "Track list"}
      tabIndex={0}
      ref={ref}
      onScroll={(e) => {
        const at = e.currentTarget.scrollTop;
        scrolled.current = at;
        // Re-render only when the first visible row changes.
        setTop((old) => (Math.floor(old / size) === Math.floor(at / size) ? old : at));
        if (allTracks) setTooltip(null);
      }}
      onPointerOver={allTracks ? showTooltip : undefined}
      onPointerOut={allTracks ? hideTooltip : undefined}
      onPointerDown={allTracks ? () => {
        setTooltip(null);
        focusSelectedRow.current = false;
      } : undefined}
      onKeyDown={libraryTable ? (event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          focusSelectedRow.current = event.target === event.currentTarget || event.target.matches(".trackrow");
        }
        if (event.key === "Escape" && checks.length && event.target.matches(".track-select input")) {
          event.stopPropagation();
          setChecks([]);
        }
        // Leave Space on row controls to the focused control.
        if (event.key === " " && event.target.closest("button, input, summary"))
          event.stopPropagation();
      } : undefined}
    >
      {!grid && (
        <div className="row thead" onContextMenu={(event) => {
          const menu = event.currentTarget.querySelector(".track-columns");
          if (!menu) return;
          event.preventDefault();
          menu.open = true;
          menu.querySelector("input")?.focus();
        }}>
          <button
            className="col-index"
            aria-label={checks.length ? "Clear the selection" : "Select all tracks"}
            title={checks.length ? "Clear the selection" : "Select all tracks"}
            onClick={() =>
              setChecks(
                checks.length ? [] : [...new Set(rows.map((t) => t.id))],
              )
            }
          >
            {checks.length ? <Check size={13} /> : "#"}
          </button>
          {visibleColumns.map(({ field, label, sortable }) => {
            if (!sortable) return <span key={field} className={"col-" + field}>{label}</span>;
            const artistSort = field === "title" && sorting.k === "artist";
            const sorted = artistSort || sorting.k === field;
            return (
              <button key={field} className={"col-" + field} onClick={() => sortBy(field)}
                data-sorted={sorted || undefined}
                title={sorted ? (artistSort ? "Artist" : label) + (sorting.desc ? ", descending" : ", ascending") : undefined}>
                <span>{artistSort ? "Artist" : label}</span>
                {sorted ? (sorting.desc ? <ArrowDown /> : <ArrowUp />) : <ArrowUpDown className="sort-hint" />}
              </button>
            );
          })}
          <span className="col-actions">
            <TrackColumns hidden={hiddenTrackColumns} squeezed={squeezed} update={setHiddenTrackColumns} />
          </span>
        </div>
      )}
      <div
        className={allTracks ? "track-table-body" : undefined}
        style={{
          display: grid ? "grid" : "block",
          gridTemplateColumns: grid
            ? `repeat(${columns}, minmax(0, 1fr))`
            : undefined,
          gap,
          alignContent: "start",
          paddingTop: grid ? (offset / columns) * size : 0,
          height: size * Math.ceil(rows.length / columns),
          position: "relative",
        }}
      >
        {rows.slice(offset, offset + count).map((t, j) => {
          const i = j + offset,
            active = selected?.id === t.id;
          const noGrid = libraryTable && !beatGrid(t);
          const pick = (e) => {
            e.stopPropagation();
            if (e.shiftKey || e.nativeEvent.shiftKey) choose({ shiftKey: true }, i, t);
            else {
              anchor.current = i;
              check(t.id);
            }
          };
          const play = (e) => {
            e.stopPropagation();
            toggle(t);
          };
          const actions = (
            <Button
              icon={MoreHorizontal}
              label={"Actions for " + t.title}
              onClick={(e) => {
                e.stopPropagation();
                openTrackMenu(e, t);
              }}
            />
          );
          const number = libraryTable ? (
            <label className="num track-select" onClick={(event) => event.stopPropagation()}>
              <input type="checkbox" aria-label={"Select " + t.title}
                checked={checked.has(t.id)} onChange={pick} />
              <span className="track-checkbox" aria-hidden="true"><Check size={11} /></span>
              <span className="track-index" aria-hidden="true">
                {active ? (
                  <span className="row-equalizer" data-playing={playing} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                ) : i + 1}
              </span>
            </label>
          ) : (
            <button
              className="num"
              type="button"
              aria-label={"Select " + t.title}
              aria-pressed={checked.has(t.id)}
              onClick={pick}
            >
              {checked.has(t.id) ? (
                <Check size={16} />
              ) : active && allTracks ? (
                <span className="row-equalizer" data-playing={playing} aria-hidden="true">
                  <i /><i /><i />
                </span>
              ) : active && playing ? (
                <AudioLines size={17} />
              ) : grid ? (
                String(i + 1).padStart(2, "0")
              ) : (
                i + 1
              )}
            </button>
          );
          return (
            <div
              className={
                (grid ? "cover-tile trackrow " : "row trackrow ") +
                (active ? "selected " : "") +
                (checked.has(t.id) ? "checked " : "") +
                (!grid && (t.offline || t.away) ? "offline" : "")
              }
              key={t.id + ":" + i}
              data-track-id={t.id}
              aria-current={allTracks && active ? true : undefined}
              tabIndex={libraryTable ? (active || (i === 0 && !hasActiveRow) ? 0 : -1) : undefined}
              onKeyDown={libraryTable ? (event) => {
                if (event.target !== event.currentTarget || event.key !== "Enter") return;
                event.preventDefault();
                event.stopPropagation();
                select(t, false, i);
                setPanel(true);
              } : undefined}
              style={{
                top: grid ? undefined : size * i,
                height: size - gap,
                "--sleeve": sleeves ? sleeveSize + "px" : undefined,
                width: "100%",
                left: 0,
                position: grid ? "relative" : "absolute",
              }}
              draggable
              onDragStart={(e) => dragTracks(e, checked.has(t.id) ? checks : [t.id])}
              onClick={(e) => choose(e, i, t)}
              onDoubleClick={(e) => {
                if (!e.target.closest("button, input, label")) toggle(t);
              }}
              onContextMenu={(e) => openTrackMenu(e, t)}
            >
              {grid ? (
                <>
                  <div className="cover-head">
                    <button
                      className="cover-title names"
                      onClick={(e) => {
                        e.stopPropagation();
                        choose(e, i, t);
                      }}
                    >
                      <strong title={t.title}>{t.title}</strong>
                      <small title={t.artist}>{t.away && "Not on this device · "}{t.artist}</small>
                    </button>
                    <div className="cover-actions">
                      {number}
                      <BasketButton t={t} />
                      <Fav t={t} />
                      {actions}
                    </div>
                  </div>
                  <div className="cover-body">
                    <button
                      className="cover-art"
                      aria-label={
                        (active && playing ? "Pause " : "Play ") + t.title
                      }
                      onClick={play}
                    >
                      <Art t={t} size={224} />
                      <span aria-hidden="true">
                        {active && playing ? <Pause /> : <Play />}
                      </span>
                    </button>
                    <VinylTelemetry track={t} />
                  </div>
                  <VinylMeta track={t} />
                </>
              ) : (
                <>
                  {number}
                  <div className="trackcell col-title">
                    <span className="track-art">
                      <Art t={t} />
                      <button className="track-play" type="button" tabIndex={-1}
                        aria-label={(active && playing ? "Pause " : "Play ") + t.title}
                        title={(active && playing ? "Pause " : "Play ") + t.title}
                        onClick={play}>{active && playing ? <Pause /> : <Play />}</button>
                    </span>
                    <Track t={t} showArtwork={false} truncationTooltip artist={displayArtist(t.artist)} />
                  </div>
                  {showColumn("signal") && (
                    <div className="track-wave-cell col-wave" data-no-grid={noGrid || undefined}>
                      <Signal t={t} libraryTable />
                      {noGrid && <span className="track-grid-warning" role="img"
                        aria-label="No beat grid" title="No beat grid" />}
                    </div>
                  )}
                  <span className="col-bpm">{t.bpm || "—"}</span>
                  <span className="col-key"><KeyTag t={t} /></span>
                  {showColumn("duration") && <span className="col-duration">{t.duration > 0 ? time(t.duration) : "—"}</span>}
                  {showColumn("genre") && <span className="col-genre" data-truncate>{t.genre || "—"}</span>}
                  {showColumn("energy") && (
                    <span className="energy col-energy" title={t.energy > 0 ? "Energy " + t.energy + " / 10" : "Energy unavailable"}
                      style={t.energy > 0 ? { "--energy": t.energy / 10 } : undefined}>
                      <small className="energy-code">{t.energy > 0 ? "E" + t.energy : "—"}</small>
                    </span>
                  )}
                  {showColumn("rating") && <TrackRating track={t} />}
                  {showColumn("bitrate") && (
                    <span className="col-bitrate" data-estimated={t.bitrateEstimated || undefined}
                      title={t.bitrate > 0 ? t.bitrate.toLocaleString() + " kbps" +
                        (t.bitrateEstimated ? ". Estimated from file size and duration" : "") : undefined}>
                      {t.bitrate > 0 ? (t.bitrateEstimated ? "≈" : "") + t.bitrate.toLocaleString() : "—"}
                    </span>
                  )}
                  <span className="row-actions">
                    <Fav t={t} />
                    <Button icon={Plus} label={"Add to set: " + t.title}
                      onClick={(event) => {
                        event.stopPropagation();
                        setModal({ type: "add", anchor: event.currentTarget, ids: [t.id] });
                      }} />
                    {actions}
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
      {tooltip && createPortal(
        <span
          className="track-tooltip"
          aria-hidden="true"
          data-above={tooltip.above}
          style={{ left: tooltip.left, top: tooltip.top }}
        >
          {tooltip.text}
        </span>,
        document.body,
      )}
    </div>
  );
}
const GROUP_PAGE = 200;
export function Groups({ rows }) {
  const { setModal, select } = useApp();
  const [field, setField] = useState("energy");
  // Rows shown per open group, keyed by group label.
  const [open, setOpen] = useState(() => new Map());
  const groups = new Map();
  for (const t of rows) {
    const v =
      field === "energy"
        ? t.energy <= 4
          ? "Warm up"
          : t.energy <= 7
            ? "Build"
            : "Peak time"
        : field === "bpm"
          ? t.bpm
            ? Math.floor(t.bpm / 5) * 5 +
              "–" +
              (Math.floor(t.bpm / 5) * 5 + 4) +
              " BPM"
            : "Unknown"
          : t[field] || "Unknown";
    if (!groups.has(v)) groups.set(v, []);
    groups.get(v).push(t);
  }
  return (
    <div className="scroll content">
      <div className="controls">
        Group by
        <SelectMenu
          aria-label="Group by"
          value={field}
          onValueChange={(value) => {
            setField(value);
            setOpen(new Map());
          }}
        >
          {["energy", "bpm", "mood", "genre", "key", "artist"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </SelectMenu>
      </div>
      {[...groups].map(([v, ts]) => (
        <details
          key={field + "\0" + v}
          onToggle={(e) => {
            const isOpen = e.currentTarget.open;
            setOpen((current) => {
              const next = new Map(current);
              if (isOpen) next.set(v, next.get(v) || GROUP_PAGE);
              else next.delete(v);
              return next;
            });
          }}
        >
          <summary>
            <ChevronRight size={16} />
            <strong>{v}</strong>
            <small>{ts.length} tracks</small>
            <Button
              icon={Plus}
              onClick={(e) => {
                e.preventDefault();
                setModal({
                  type: "create",
                  name: v,
                  kind: "playlist",
                  ids: ts.map((t) => t.id),
                });
              }}
            >
              Playlist
            </Button>
          </summary>
          {/* Closed groups stay empty. Each cover renders on a canvas, so large libraries page in. */}
          {ts.slice(0, open.get(v) || 0).map((t) => (
            <button className="mini" key={t.id} onClick={() => select(t)}>
              <Track t={t} />
              <KeyTag t={t} />
              {t.bpm} BPM
            </button>
          ))}
          {open.has(v) && ts.length > open.get(v) && (
            <Button
              className="menu"
              onClick={() =>
                setOpen((current) => new Map(current).set(v, current.get(v) + GROUP_PAGE))
              }
            >
              Show {Math.min(GROUP_PAGE, ts.length - open.get(v))} more
            </Button>
          )}
        </details>
      ))}
    </div>
  );
}
// Width follows file duration. Height shows the energy estimate.
function SetTimeline({ tracks, chapters, selectChapter }) {
  const { look } = useApp();
  const isLight = lightWaveform(look.style);
  const { selected, select, library } = useApp();
  const [hover, setHover] = useState(null);
  const positions = chapters.flatMap((c, i) => c.ids.map(() => i));
  const focus =
    tracks[hover] || tracks.find((t) => t === selected) || tracks[0];
  const duration = tracks.reduce((s, t) => s + t.duration, 0);
  const saved = tracks.filter(
    (t, i) => i && library.mixes?.[JSON.stringify([tracks[i - 1].id, t.id])],
  ).length;
  return (
    <div className="timeline">
      <header>
        <b>Set energy</b>
        <span>{focus.title}</span>
        <small>{focus.energy}/10</small>
      </header>
      <div className="energy-band" onMouseLeave={() => setHover(null)}>
        {tracks.map((t, i) => (
          <button
            key={i}
            className={t === focus ? "focus" : ""}
            style={{ flexGrow: t.duration, "--level": t.energy * 9 + "%" }}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onMouseEnter={() => setHover(i)}
            onClick={() => {
              selectChapter(positions[i]);
              select(t, false, i);
            }}
            title={t.title + " · " + time(t.duration) + " · Energy " + t.energy}
          >
            <svg
              viewBox="0 0 288 48"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <WaveBars colors={t.rgbOverview} levels={t.rgbOverview ? undefined : t.overview}
                width={288} height={48} baseline={48} light={isLight} mode={look.waveform} />
            </svg>
          </button>
        ))}
      </div>
      <div className="timeline-caption">
        <span>0:00</span>
        {tracks.length > 1 && (
          <span>
            {saved} of {tracks.length - 1} mixes saved
          </span>
        )}
        <span>{time(duration)}</span>
      </div>
    </div>
  );
}
export function SetView({ list, open, setOpen }) {
  const { finder, openFinder, byId, saveList, setModal, select, toggle, selected, library, notify, checks, setChecks } =
    useApp();
  const [playlistIndex, setPlaylistIndex] = useState(0);
  const index = finder?.chapter ?? playlistIndex;
  function setIndex(chapter) {
    if (!finder) return setPlaylistIndex(chapter);
    if (chapter !== ci) finder.visit({ chapter, afterId: list.chapters[chapter].ids.at(-1) });
  }
  const anchor = useRef(null);
  const touchReorder = useTouchReorder(move);
  const ci = Math.min(index, list.chapters.length - 1);
  const chapters = list.chapters,
    c = chapters[ci];
  const ids = useMemo(() => chapters.flatMap(c => c.ids), [chapters]),
    used = new Set(ids);
  const prior = chapters.slice(0, ci + 1).flatMap((c) => c.ids);
  const reference = c.ids.indexOf(finder?.afterId);
  const slot = reference < 0 ? c.ids.length : reference + 1;
  const seed = byId.get(prior[prior.length - c.ids.length + slot - 1]);
  function save(chapters) {
    return saveList({ ...list, chapters });
  }
  function update(patch) {
    return save(chapters.map((v, i) => (i === ci ? { ...v, ...patch } : v)));
  }
  function move(from, to) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || from < 0 ||
      to < 0 || from >= c.ids.length || to >= c.ids.length) return;
    const ids = c.ids.slice();
    ids.splice(to, 0, ...ids.splice(from, 1));
    update({ ids });
  }
  function reorder(from, index) {
    const group = new Set(from.ids);
    const target = c.ids[index];
    if (group.has(target)) return;
    const ids = c.ids.filter((id) => !group.has(id));
    const to = ids.indexOf(target) + (index > from.index ? 1 : 0);
    ids.splice(to, 0, ...c.ids.filter((id) => group.has(id)));
    update({ ids });
  }
  const selectedRows = c.ids.filter((id) => checks.includes(id));
  const selectedStart = c.ids.indexOf(selectedRows[0]);
  const selectedEnd = c.ids.indexOf(selectedRows.at(-1));
  function choose(event, track, row) {
    if (event.shiftKey && anchor.current !== null) {
      const first = Math.min(row, anchor.current);
      const last = Math.max(row, anchor.current);
      setChecks([...new Set([...checks, ...c.ids.slice(first, last + 1)])]);
      return;
    }
    anchor.current = row;
    if (event.metaKey || event.ctrlKey) {
      setChecks(checks.includes(track.id) ? checks.filter((id) => id !== track.id) : [...checks, track.id]);
    } else {
      setChecks([]);
      select(track);
    }
  }
  function add(...added) {
    const fresh = added.filter((id) => byId.has(id) && !used.has(id));
    if (!fresh.length) return false;
    const ids = c.ids.slice();
    ids.splice(slot, 0, ...fresh);
    if (finder) finder.visit({ afterId: fresh.at(-1) });
    return update({ ids });
  }
  const sequence = ids.map((id) => byId.get(id)).filter(Boolean);
  return (
    <div className={"scroll content builder" + (finder ? " set-editor" : "")}>
      <div className="running-order">
        {finder && !open && <Button className="finder-reopen" icon={Plus} onClick={openFinder}>Find tracks</Button>}
        {!!sequence.length && (
          <SetTimeline
            tracks={sequence}
            chapters={chapters}
            selectChapter={setIndex}
          />
        )}
        <div className="chapters">
          {chapters.map((ch, i) => (
            <button
              className={i === ci ? "active" : ""}
              key={i}
              onClick={() => { setIndex(i); setChecks([]); anchor.current = null; }}
            >
              {ch.name} · {ch.ids.length}
            </button>
          ))}
          <Button
            icon={Plus}
            label="New chapter"
            onClick={() => setModal({ type: "chapter", list })}
          />
        </div>
        <div className="controls">
          <Button
            icon={Pencil}
            label="Edit chapter"
            onClick={() => setModal({ type: "chapter", list, ci })}
          />
          <small>
            {total(c.ids.map((id) => byId.get(id)).filter(Boolean))}
          </small>
          <span className="spacer" />
          {selectedRows.length > 1 && <>
            <Button icon={ArrowUp} label="Move selected tracks up" disabled={selectedStart < 1}
              onClick={() => reorder({ ids: selectedRows, index: selectedStart }, selectedStart - 1)} />
            <Button icon={ArrowDown} label="Move selected tracks down" disabled={selectedEnd >= c.ids.length - 1}
              onClick={() => reorder({ ids: selectedRows, index: selectedStart }, selectedEnd + 1)} />
          </>}
          <label>
            Target energy{" "}
            <SelectMenu
              value={c.target || 0}
              onValueChange={(value) => update({ target: +value })}
            >
              {Array.from({ length: 11 }, (_, i) => (
                <option value={i} key={i}>
                  {i || "Any"}
                </option>
              ))}
            </SelectMenu>
          </label>
          <Button
            icon={Download}
            label="Export chapter"
            disabled={!c.ids.length}
            onClick={() =>
              setModal({ type: "export", ids: c.ids, name: c.name })
            }
          />
        </div>
        <div
          className="sequence"
          data-drop-zone="list"
          data-reorder-list={list.id + ":" + ci}
          onDragOver={(event) => {
            if (!hasTracks(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = sequenceFrom(list.id, ci) ? "move" : "copy";
          }}
          onDrop={(event) => {
            if (!hasTracks(event)) return;
            event.preventDefault();
            noteDrop("list");
            const from = sequenceFrom(list.id, ci);
            const row = event.target.closest("[data-reorder-index]");
            if (from) reorder(from, row ? Number(row.dataset.reorderIndex) : c.ids.length - 1);
            else if (!add(...droppedTracks(event))) notify("Already in this list.");
          }}
        >
          {!c.ids.length && (
            <Empty>
              Find tracks in the track picker to start this{" "}
              {list.kind === "set" ? "chapter" : "playlist"}.
            </Empty>
          )}
          {c.ids.map((id, i) => {
            const t = byId.get(id),
              prev = byId.get(prior[prior.length - c.ids.length + i - 1]);
            if (!t) return null;
            return (
              <div
                key={id + i}
                className={"mini " + (t === selected || checks.includes(id) ? "highlight" : "")}
                data-reorder-index={i}
                data-track-id={id}
                draggable
                onDragStart={(event) => {
                  const ids = checks.includes(id) ? c.ids.filter((track) => checks.includes(track)) : [id];
                  dragTracks(event, ids, { list: list.id, chapter: ci, scope: list.id + ":" + ci, index: i, ids });
                }}
                onClick={(event) => choose(event, t, i)}
                onDoubleClick={() => toggle(t)}
              >
                <span className="reorder-grip" aria-hidden="true" {...touchReorder}>
                  <GripVertical size={16} />
                </span>
                <Track t={t} />
                {prev && (
                  <button
                    aria-label={"Preview transition to " + t.title}
                    title={"Preview · " + describe(prev, t)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setModal({ type: "preview", a: prev, b: t });
                    }}
                  >
                    {library.mixes?.[JSON.stringify([prev.id, t.id])] ? (
                      <BookmarkCheck size={14} />
                    ) : (
                      <Play size={12} />
                    )}
                    <em>{match(prev, t).score}</em>
                  </button>
                )}
                <KeyTag t={t} />
                <small>{t.bpm} BPM</small>
                <Button
                  icon={ArrowUp}
                  label="Move up"
                  disabled={!i}
                  onClick={(e) => {
                    e.stopPropagation();
                    move(i, i - 1);
                  }}
                />
                <Button
                  icon={ArrowDown}
                  label="Move down"
                  disabled={i === c.ids.length - 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    move(i, i + 1);
                  }}
                />
                <Button
                  icon={X}
                  label="Remove from chapter"
                  onClick={(e) => {
                    e.stopPropagation();
                    update({ ids: c.ids.filter((_, j) => j !== i) });
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
      {(!finder || open) && <TrackPicker
        hideFinder={() => setOpen(false)}
        title="Add tracks"
        ids={ids}
        before={seed}
        target={c.target}
        add={add}
        contextKey={ci}
      />}
    </div>
  );
}
