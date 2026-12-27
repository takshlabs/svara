import { useState, useRef, useEffect, useMemo } from "react";
import {
  Plus,
  BookmarkCheck,
  Check,
  MoreHorizontal,
  ListPlus,
  Flag,
  ChartColumn,
  Play,
  Pause,
  AudioLines,
  GripVertical,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Trash2,
  ChevronDown,
  Sparkles,
  Download,
  Pencil,
  X,
  ChevronRight,
} from "lucide-react";
import {
  useApp,
  Button,
  KeyTag,
  Fav,
  BasketButton,
  dragTracks,
  droppedTracks,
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
const signalWidth = 288;
const strongMatch = 85;

function VinylPlayhead({ track, scale }) {
  const { audio } = useApp();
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
  }, [audio, track.id]);
  return position > 0 ? (
    <line
      className="signal-playhead"
      x1={position * scale}
      x2={position * scale}
      y2={28}
    />
  ) : null;
}

function Signal({ t, vinyl = false }) {
  const { seek, selected } = useApp();
  const d = useMemo(
    () =>
      Array.from(atob(t.overview || ""), (s, i) => {
        const v = Math.max(1, 13 * Math.pow(s.charCodeAt(0) / 100, 1.45));
        return (
          "M" +
          (i * 3 + 1) +
          " " +
          (14 - v).toFixed(1) +
          "v" +
          (2 * v).toFixed(1)
        );
      }).join(""),
    [t.overview],
  );
  const scale = t.duration ? signalWidth / t.duration : 0;
  return (
    <button
      className={vinyl ? "vinyl-signal" : "col-signal"}
      type="button"
      title="Play from waveform"
      aria-label={"Seek in " + t.title}
      onClick={(e) => {
        e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        seek(
          e.detail
            ? Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) *
                t.duration
            : 0,
          true,
          t,
        );
      }}
    >
      <svg
        viewBox={`0 0 ${signalWidth} 28`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {vinyl && (
          <>
            <line x2={signalWidth} y1={14} y2={14} className="signal-center" />
            {t.cues.map((cue, i) =>
              cue.end > cue.time ? (
                <rect
                  key={i}
                  className="signal-loop"
                  x={cue.time * scale}
                  width={(cue.end - cue.time) * scale}
                  height={28}
                />
              ) : null,
            )}
          </>
        )}
        <path d={d} stroke="currentColor" strokeWidth={2} />
        {t.cues.map((c, i) => (
          <line
            key={i}
            x1={c.time * scale}
            x2={c.time * scale}
            y2={28}
            stroke={vinyl ? "var(--warning)" : "var(--secondary)"}
            strokeWidth={2}
          />
        ))}
        {vinyl && selected?.id === t.id && (
          <VinylPlayhead key={t.id} track={t} scale={scale} />
        )}
      </svg>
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
      <div className="vinyl-energy">
        <span>Energy</span>
        <div className="meter-leds" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <i key={index} className={index < energy ? "lit" : ""} />
          ))}
        </div>
        <strong>{track.energy}/10</strong>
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
      {track.cues.length > 0 && (
        <span className="cover-cues">
          {track.cues.length} {track.cues.length === 1 ? "cue" : "cues"}
        </span>
      )}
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

export function Rows({ rows }) {
  const {
    select,
    selected,
    playing,
    setTab,
    setPanel,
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
  const [touch, setTouch] = useState(
    () => matchMedia("(pointer: coarse)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(pointer: coarse)");
    const update = () => setTouch(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const gap = grid ? 16 : 0;
  // A vinyl card needs room for the waveform and the transport controls.
  const columns = !grid || width < 576 ? 1 : width < 1152 ? 2 : 4;
  const size = grid ? 264 + gap : dense ? (touch ? 48 : 40) : 56;
  const anchor = useRef(null);
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
    setTop(0);
    anchor.current = null;
  }, [sorting, terms, filters]);
  const offset = Math.max(0, Math.floor(top / size) - 5) * columns;
  const count = Math.max(24, (Math.ceil(height / size) + 11) * columns);
  const checked = new Set(checks);
  useEffect(() => {
    const i = rows.indexOf(selected);
    if (i < 0 || !ref.current) return;
    const y = Math.floor(i / columns) * size;
    const el = ref.current;
    if (y < el.scrollTop || y + size > el.scrollTop + el.clientHeight - 36)
      el.scrollTop = Math.max(0, y - size * 2);
  }, [selected?.id]);
  function choose(e, i, t) {
    if (e.shiftKey && anchor.current !== null) {
      const from = Math.min(i, anchor.current),
        to = Math.max(i, anchor.current);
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
  return (
    <div
      className={"table " + layout}
      role="region"
      aria-label={grid ? "Track gallery" : "Track list"}
      tabIndex={0}
      ref={ref}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
    >
      {!grid && (
        <div className="row thead">
          <button
            aria-label="Select all tracks"
            onClick={() =>
              setChecks(
                checks.length ? [] : [...new Set(rows.map((t) => t.id))],
              )
            }
          >
            {checks.length ? <Check size={15} /> : "#"}
          </button>
          {[
            "title",
            "signal",
            "bpm",
            "key",
            "energy",
            "dance",
            "genre",
            "mood",
            "db",
            "cues",
            "duration",
          ].map((k, i) =>
            k === "signal" || k === "cues" ? (
              <span className={"col-" + k} key={k}>
                {k === "signal" ? "Waveform" : "Cues"}
              </span>
            ) : (
              <button key={k} className={"col-" + k} onClick={() => sortBy(k)}>
                {
                  [
                    "Track title",
                    "",
                    "BPM",
                    "Key",
                    "Energy",
                    "Dance",
                    "Genre",
                    "Mood",
                    "RMS",
                    "",
                    "Time",
                  ][i]
                }
                {sorting.k === k ? (
                  sorting.desc ? (
                    <ArrowDown />
                  ) : (
                    <ArrowUp />
                  )
                ) : i === 0 ? (
                  <ArrowUpDown />
                ) : null}
              </button>
            ),
          )}
        </div>
      )}
      <div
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
          const pick = (e) => {
            e.stopPropagation();
            if (e.shiftKey) choose(e, i, t);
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
                setModal({ type: "actions", t });
              }}
            />
          );
          const number = (
            <button
              className="num"
              type="button"
              aria-label={"Select " + t.title}
              aria-pressed={checked.has(t.id)}
              onClick={pick}
            >
              {checked.has(t.id) ? (
                <Check size={16} />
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
                (checked.has(t.id) ? "checked" : "")
              }
              key={t.id + ":" + i}
              style={{
                top: grid ? undefined : size * i,
                height: size - gap,
                width: "100%",
                left: 0,
                position: grid ? "relative" : "absolute",
              }}
              draggable
              onDragStart={(e) =>
                dragTracks(e, checked.has(t.id) ? checks : [t.id])
              }
              onClick={(e) => choose(e, i, t)}
              onDoubleClick={(e) => {
                if (!e.target.closest("button")) toggle(t);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setModal({ type: "actions", t });
              }}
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
                      <small title={t.artist}>{t.artist}</small>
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
                  <div className="trackcell">
                    <Track t={t} />
                    <button
                      className="overlay"
                      aria-label={"Play " + t.title}
                      onClick={play}
                    >
                      {active && playing ? <Pause /> : <Play />}
                    </button>
                    <BasketButton t={t} size={15} />
                  </div>
                  <Signal t={t} />
                  <span className="col-bpm">{t.bpm || "—"}</span>
                  <span>
                    <KeyTag t={t} />
                  </span>
                  <span
                    className="energy"
                    title={"Energy " + t.energy + " / 10"}
                  >
                    {Array.from({ length: 10 }, (_, k) => (
                      <i key={k} className={k < t.energy ? "lit" : ""} />
                    ))}
                    <small>{t.energy}</small>
                  </span>
                  <span className="col-dance" title={`Danceability ${t.dance} / 10`}>
                    <span className="dance-blocks" aria-hidden="true" style={{ "--dance": t.dance }} />
                    {t.dance}
                  </span>
                  <span className="col-genre" title={t.genre}>
                    {t.genre}
                  </span>
                  <span className="col-mood" title={t.mood}>{t.mood}</span>
                  <span className="col-db">
                    {Number.isFinite(t.db) ? t.db.toFixed(1) + " dB" : "—"}
                  </span>
                  <span className="col-cues">
                    {t.cues.length}
                    <span className="row-tools" onClick={e => e.stopPropagation()}>
                      <Button icon={Flag} label={"Cues for " + t.title} onClick={() => {
                        select(t);
                        setTab("Cues");
                        setPanel(true);
                      }} />
                      {!t.demo && <Button icon={ChartColumn} label={"Analysis for " + t.title} onClick={() => {
                        select(t);
                        setTab("Analysis");
                        setPanel(true);
                      }} />}
                      <Button icon={ListPlus} label={"Add to list: " + t.title}
                        onClick={() => setModal({ type: "add", ids: [t.id] })} />
                    </span>
                  </span>
                  <span className="col-duration">{time(t.duration)}</span>
                  <Fav t={t} />
                  {actions}
                </>
              )}
            </div>
          );
        })}
      </div>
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
        <select
          aria-label="Group by"
          value={field}
          onChange={(e) => {
            setField(e.target.value);
            setOpen(new Map());
          }}
        >
          {["energy", "bpm", "mood", "genre", "key", "artist"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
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
              <path
                stroke="currentColor"
                strokeWidth="2"
                d={Array.from(atob(t.overview || ""), (s, j) => {
                  const h = Math.max(1, s.charCodeAt(0) * 0.47);
                  return "M" + (j * 3 + 1) + " 48v-" + h.toFixed(1);
                }).join("")}
              />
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
export function SetView({ list }) {
  const { byId, saveList, setModal, select, toggle, selected, library } =
    useApp();
  const [index, setIndex] = useState(0);
  const ci = Math.min(index, list.chapters.length - 1);
  const chapters = list.chapters,
    c = chapters[ci];
  const ids = chapters.flatMap((c) => c.ids),
    used = new Set(ids);
  const prior = chapters.slice(0, ci + 1).flatMap((c) => c.ids);
  const seed = byId.get(prior.at(-1));
  function save(chapters) {
    return saveList({ ...list, chapters });
  }
  function update(patch) {
    return save(chapters.map((v, i) => (i === ci ? { ...v, ...patch } : v)));
  }
  function move(from, to) {
    const ids = c.ids.slice();
    ids.splice(to, 0, ...ids.splice(from, 1));
    update({ ids });
  }
  function add(...added) {
    const fresh = added.filter((id) => byId.has(id) && !used.has(id));
    if (!fresh.length) return false;
    return update({ ids: [...c.ids, ...fresh] });
  }
  const sequence = ids.map((id) => byId.get(id)).filter(Boolean);
  return (
    <div className="scroll content builder">
      <div className="running-order">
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
              onClick={() => setIndex(i)}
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
          <label>
            Target energy{" "}
            <select
              value={c.target || 0}
              onChange={(e) => update({ target: +e.target.value })}
            >
              {Array.from({ length: 11 }, (_, i) => (
                <option value={i} key={i}>
                  {i || "Any"}
                </option>
              ))}
            </select>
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
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => add(...droppedTracks(e))}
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
                className={"mini " + (t === selected ? "highlight" : "")}
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("position", String(i))
                }
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const v = e.dataTransfer.getData("position");
                  if (v !== "") move(+v, i);
                }}
                onClick={() => select(t)}
                onDoubleClick={() => toggle(t)}
              >
                <GripVertical size={16} />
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
      <TrackPicker
        title="Add tracks"
        ids={ids}
        before={seed}
        target={c.target}
        add={add}
        contextKey={ci}
      />
    </div>
  );
}
