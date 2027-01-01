import { useState, useMemo, useRef, useLayoutEffect } from "react";
import {
  AlignHorizontalSpaceAround,
  GitCommitHorizontal,
  ArrowLeft,
  ArrowRight,
  Focus,
  Maximize2,
  Minimize2,
  Minus,
  RotateCcw,
  Square,
  Trash2,
  ListPlus,
} from "lucide-react";
import {
  Pause,
  Play,
  Plus,
  Disc3,
} from "./brand/icons";
import { Button, useApp, KeyTag, droppedTracks, hasTracks, noteDrop } from "./common";
import { Art } from "./art";
import { describe, match } from "./music.mjs";
import { tempoNote } from "./discovery.mjs";
import { TrackPicker } from "./track-picker";

const spacing = 246;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function layout(count, slots = []) {
  const points = [];
  for (let i = 0; i < count; i++) {
    const last = points.at(-1);
    points.push(
      slots[i] ?? { x: last ? last.x + spacing : 0, y: last ? last.y : 0 },
    );
  }
  return points;
}
function PlayerButton({ track }) {
  const { playing, selected, toggle } = useApp();
  const active = playing && selected?.id === track.id;
  return (
    <Button
      className="record-play"
      icon={active ? Pause : Play}
      label={(active ? "Pause " : "Play ") + track.title}
      onClick={() => toggle(track)}
    />
  );
}

function TransitionConnector({ before, after, position, onInsert, onPreview }) {
  const fit = match(before, after);
  const delta = Math.round(fit.shift * 1000) / 10;
  const shift = fit.shift === null ? "—" : (delta < 0 ? "−" : "+") + Math.abs(delta) + "%";
  return (
    <div className="set-connector" style={position}>
      <Button icon={Plus} size={14} label={"Insert before " + after.title} onClick={onInsert} />
      <button
        className="connector-match"
        type="button"
        aria-label={`Preview the mix from ${before.title} to ${after.title}`}
        onClick={onPreview}
      >
        {shift} · {after.key || "—"}
      </button>
      <div className="connector-preview" aria-hidden="true">
        <strong>{before.title} → {after.title}</strong>
        <span>{fit.why} · {tempoNote(fit)} · {fit.score}% match</span>
      </div>
    </div>
  );
}

export function SetCanvas({ list, open, setOpen }) {
  const {
    rows,
    byId,
    saveList,
    setModal,
    notify,
    selected,
    playing,
    pickerField,
    openTrackMenu,
  } = useApp();
  const chapter = list.chapters[0];
  const count = rows.length;
  const points = useMemo(
    () => layout(Math.max(2, count), chapter.slots),
    [chapter, count],
  );
  const [insert, setInsert] = useState(null);
  const index = insert ? rows.findIndex((t) => t.id === insert) : -1;
  const slot = index > 0 ? index : count;
  const [focus, setFocus] = useState(false);
  const [round, setRound] = useState(true);
  const [camera, setCamera] = useState(null);
  const [size, setSize] = useState({ w: 600, h: 440 });
  const [drag, setDrag] = useState(null);
  const writing = useRef(false);
  const stage = useRef(null);
  const gesture = useRef(null);
  useLayoutEffect(() => {
    function cancel(event) {
      const active = gesture.current;
      if (!active || (event.type === "keydown" && event.key !== "Escape")) return;
      if (event.type === "keydown") event.preventDefault();
      gesture.current = null;
      if (stage.current?.hasPointerCapture(active.id)) stage.current.releasePointerCapture(active.id);
      setDrag(null);
      setCamera(active.view);
    }
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", cancel, true);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", cancel, true);
    };
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  function fit(nodes) {
    const ys = nodes.map((p) => p.y);
    const low = Math.min(...ys),
      high = Math.max(...ys);
    const width = nodes.at(-1).x - nodes[0].x;
    return {
      x: nodes[0].x + width / 2,
      y: (low + high) / 2 + (count ? 52 : 0),
      z: clamp(
        Math.min(
          (size.w - 40) / (width + 180),
          (size.h - 132) / (high - low + 264),
        ),
        0.025,
        1,
      ),
    };
  }
  const view = camera ?? fit(points);
  const { x, y, z } = view;
  function zoom(factor, dx = 0, dy = 0) {
    const next = clamp(z * factor, 0.025, 2);
    setCamera({
      x: x + dx * (1 / z - 1 / next),
      y: y + dy * (1 / z - 1 / next),
      z: next,
    });
  }
  useLayoutEffect(() => {
    const el = stage.current;
    function wheel(e) {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || e.deltaMode || Math.abs(e.deltaY) >= 90)
        zoom(
          Math.exp(-e.deltaY * 0.002),
          e.clientX - rect.left - size.w / 2,
          e.clientY - rect.top - size.h / 2,
        );
      else setCamera({ x: x + e.deltaX / z, y: y + e.deltaY / z, z });
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });
  async function commit(ids, slots) {
    if (writing.current) return false;
    writing.current = true;
    try {
      await saveList({
        ...list,
        chapters: [{ ...chapter, ids, slots }, ...list.chapters.slice(1)],
      });
      setInsert(null);
      return true;
    } catch (error) {
      notify(error.message);
      return false;
    } finally {
      writing.current = false;
    }
  }
  function add(id, at = slot) {
    if (
      !byId.has(id) ||
      rows.some((track) => track.id === id) ||
      writing.current
    )
      return false;
    const ids = chapter.ids.slice();
    ids.splice(at, 0, id);
    const slots = points.slice(0, count);
    const left = slots[at - 1],
      right = slots[at];
    const node = {
      x: left ? left.x + spacing : 0,
      y: left && right ? (left.y + right.y) / 2 : (left?.y ?? 0),
    };
    if (right) {
      const shift = Math.max(0, node.x + spacing - right.x);
      for (let i = at; i < count; i++)
        slots[i] = { ...slots[i], x: slots[i].x + shift };
    }
    slots.splice(at, 0, node);
    if (count >= 2 && (camera || fit(slots).z < 0.65))
      setCamera({ ...node, z: Math.max(0.65, z) });
    return commit(ids, slots);
  }
  // One track goes in at the insert point; several go on the end in order.
  function drop(ids) {
    if (ids.length < 2) return add(ids[0]);
    const fresh = ids.filter((id) => byId.has(id) && !chapter.ids.includes(id));
    if (!fresh.length) return false;
    setCamera(null);
    return commit([...chapter.ids, ...fresh], points.slice(0, count));
  }
  function remove(i) {
    const slots = points.slice(0, count);
    slots.splice(i, 1);
    if (i > 0 && i < slots.length) {
      const gap = slots[i].x - points[i].x;
      for (let j = i; j < slots.length; j++)
        slots[j] = { ...slots[j], x: slots[j].x - gap };
    }
    setCamera(null);
    commit(
      chapter.ids.filter((_, j) => j !== i),
      slots,
    );
  }
  function move(i, to) {
    const ids = chapter.ids.slice();
    ids.splice(to, 0, ...ids.splice(i, 1));
    commit(ids, points.slice(0, count));
  }
  function start(e) {
    if (
      e.button !== 0 ||
      e.target.closest("button") ||
      gesture.current ||
      writing.current
    )
      return;
    const i = Number(e.target.closest("[data-node]")?.dataset.node ?? -1);
    stage.current.setPointerCapture(e.pointerId);
    gesture.current = { id: e.pointerId, i, x: e.clientX, y: e.clientY, view };
  }
  function motion(e) {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    const dx = (e.clientX - g.x) / g.view.z,
      dy = (e.clientY - g.y) / g.view.z;
    if (g.i < 0) setCamera({ ...g.view, x: g.view.x - dx, y: g.view.y - dy });
    else {
      const p = points[g.i];
      setDrag({ i: g.i, x: p.x + dx, y: p.y + dy });
    }
  }
  function end(e) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!drag || e.type !== "pointerup") {
      setDrag(null);
      return;
    }
    const nodes = ordered
      .slice(0, count)
      .map(({ p, t }) => ({ ...p, id: t.id }));
    const to = nodes.findIndex((n) => n.id === rows[drag.i].id);
    const slots = nodes.map(({ x, y }, i) => ({
      x:
        to !== drag.i
          ? points[i].x
          : i === drag.i
            ? clamp(
                x,
                (nodes[i - 1]?.x ?? -Infinity) + 210,
                (nodes[i + 1]?.x ?? Infinity) - 210,
              )
            : x,
      y,
    }));
    commit(
      nodes.map((n) => n.id),
      slots,
    ).finally(() => setDrag(null));
  }
  const ordered = points.map((p, i) => ({
    p: drag?.i === i ? drag : p,
    t: rows[i],
    original: i,
  }));
  if (drag && count > 1) ordered.sort((a, b) => a.p.x - b.p.x);
  // Make space on both sides of the pointer as a record crosses its neighbors.
  const nodes = ordered.map(({ p }) => p);
  if (drag && count > 1) {
    const current = ordered.findIndex((item) => item.original === drag.i);
    for (const direction of [-1, 1]) {
      for (let i = current + direction; i >= 0 && i < count; i += direction) {
        const neighbor = nodes[i - direction];
        const gap = direction * (nodes[i].x - neighbor.x);
        if (gap >= 210) break;
        nodes[i] = { ...nodes[i], x: neighbor.x + direction * 210 };
      }
    }
  }
  function browse(at) {
    setInsert(rows[at]?.id ?? null);
    setOpen(true);
    requestAnimationFrame(() => pickerField.current?.focus());
  }
  return (
    <div className={"set-board" + (focus ? " expanded" : "")}>
      <div
        className="set-stage"
        ref={stage}
        onPointerDown={start}
        onPointerMove={motion}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        data-drop-zone="set"
        onDragOver={(event) => { if (hasTracks(event)) event.preventDefault(); }}
        onDrop={(event) => {
          const ids = droppedTracks(event);
          if (!ids.length) return;
          event.preventDefault();
          noteDrop("set");
          if (!drop(ids)) notify("Already in this set.");
        }}
        style={{
          backgroundSize:
            22 * Math.max(0.5, z) + "px " + 22 * Math.max(0.5, z) + "px",
          backgroundPosition: `${size.w / 2 - x * z}px ${size.h / 2 - y * z}px`,
        }}
      >
        <div className="board-tools">
          <Button
            icon={round ? Square : Disc3}
            label={round ? "Show covers" : "Show records"}
            onClick={() => setRound(!round)}
          />
          <Button
            icon={AlignHorizontalSpaceAround}
            label="Straighten tracks"
            disabled={!count}
            onClick={() => {
              setCamera(null);
              commit(chapter.ids, []);
            }}
          />
          <Button
            icon={RotateCcw}
            label="Reset set"
            disabled={!count}
            onClick={() =>
              setModal({
                type: "confirm",
                title: "Reset this set?",
                msg: "Remove all tracks from this set. The tracks stay in your library.",
                run: () => {
                  setCamera(null);
                  return commit([], []);
                },
              })
            }
          />
          <Button
            icon={ListPlus}
            label="Save as playlist"
            disabled={!count}
            onClick={() =>
              setModal({
                type: "create",
                kind: "playlist",
                ids: chapter.ids,
                name: list.name,
              })
            }
          />
          <Button
            icon={focus ? Minimize2 : Maximize2}
            label={focus ? "Exit focus view" : "Focus view"}
            onClick={() => setFocus(!focus)}
          />
          <Button className="primary add-record" icon={Plus} onClick={() => browse(count)}>
            Add track
          </Button>
        </div>
        <div
          className={drag ? "record-world dragging" : "record-world"}
          style={{
            transition: drag ? "none" : undefined,
            transform: `scale(${z}) translate(${-x}px,${-y}px)`,
          }}
        >
          <svg className="set-links" width="1" height="1">
            <defs>
              <marker
                id="set-tip"
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path
                  d="M1 1L6 4L1 7"
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </marker>
            </defs>
            {nodes.slice(1).map((p, i) => {
              const a = nodes[i],
                mid = (p.x + a.x) / 2;
              const start = a.x + 75,
                finish = p.x - 81;
              if (finish <= start) return null;
              return (
                <path
                  key={i}
                  d={`M${start},${a.y} C${mid},${a.y} ${mid},${p.y} ${finish},${p.y}`}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2"
                  strokeDasharray={count < 2 ? "4 5" : undefined}
                  markerEnd="url(#set-tip)"
                />
              );
            })}
          </svg>
          {!drag && nodes.slice(1, count).map((point, i) => {
            const before = rows[i];
            const after = rows[i + 1];
            return (
              <TransitionConnector
                key={after.id}
                before={before}
                after={after}
                position={{
                  left: (point.x + nodes[i].x) / 2,
                  top: (point.y + nodes[i].y) / 2,
                }}
                onInsert={() => browse(i + 1)}
                onPreview={() => setModal({ type: "preview", a: before, b: after, audition: true })}
              />
            );
          })}
          {nodes.map((p, i) => {
            const { t, original } = ordered[i];
            const style = { transform: `translate(${p.x}px,${p.y}px)` };
            if (!t)
              return (
                <button
                  key={i}
                  style={style}
                  className="seed-slot"
                  onClick={() => browse(count)}
                >
                  <Plus />
                  <span>{i ? "Second track" : "First track"}</span>
                </button>
              );
            return (
              <div
                key={t.id}
                data-node={original}
                data-track-id={t.id}
                onContextMenu={(event) => openTrackMenu(event, t)}
                style={style}
                className={
                  "set-record" +
                  (round ? " round" : "") +
                  (drag?.i === original ? " moving" : "") +
                  (playing && selected?.id === t.id ? " sounding" : "")
                }
              >
                <div className="sleeve">
                  <Art t={t} size={300} />
                  <PlayerButton track={t} />
                  <b>{String(i + 1).padStart(2, "0")}</b>
                </div>
                <strong title={t.title}>{t.title}</strong>
                <small>{t.artist}</small>
                <div className="record-info">
                  {t.bpm || "—"} BPM <KeyTag t={t} /> E{t.energy}
                </div>
                <div className="record-actions">
                  <Button
                    icon={ArrowLeft}
                    label="Move earlier"
                    disabled={!i}
                    onClick={() => move(i, i - 1)}
                  />
                  {i > 0 && (
                    <Button
                      icon={GitCommitHorizontal}
                      label={"Preview transition to " + t.title}
                      title={describe(rows[i - 1], t)}
                      onClick={() =>
                        setModal({ type: "preview", a: rows[i - 1], b: t })
                      }
                    />
                  )}
                  <Button
                    icon={Trash2}
                    label={"Remove " + t.title}
                    onClick={() => remove(i)}
                  />
                  <Button
                    icon={ArrowRight}
                    label="Move later"
                    disabled={i === count - 1}
                    onClick={() => move(i, i + 1)}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div className="board-footer">
          <Button icon={Minus} label="Zoom out" onClick={() => zoom(0.8)} />
          <button onClick={() => setCamera({ ...view, z: 1 })}>
            {Math.round(z * 100)}%
          </button>
          <Button icon={Plus} label="Zoom in" onClick={() => zoom(1.25)} />
          <Button
            icon={Focus}
            label="Fit set"
            onClick={() => setCamera(null)}
          />
        </div>
        {count < 2 && <div className="board-hint">Choose two seed tracks</div>}
      </div>
      {open && (
        <TrackPicker
          title={
            count < 2
              ? "Seed tracks"
              : rows[slot]
                ? "Insert a track"
                : "Add tracks"
          }
          ids={rows.map((t) => t.id)}
          before={rows[slot - 1]}
          after={rows[slot]}
          add={(id) => add(id)}
          close={() => {
            setOpen(false);
            setInsert(null);
            requestAnimationFrame(() =>
              stage.current?.querySelector(".add-record")?.focus(),
            );
          }}
        />
      )}
    </div>
  );
}
