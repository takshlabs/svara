import { useImperativeHandle, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import {
  Focus,
  ListPlus,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  Redo2,
  RotateCcw,
  Spline,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  Pause,
  Play,
  Plus,
  X,
} from "./brand/icons";
import {
  Button,
  KeyTag,
  droppedTracks,
  noteDrop,
  hasTracks,
  total,
  useApp,
} from "./common";
import { Art } from "./art";
import {
  arrange,
  branch,
  cardHeight,
  cardWidth,
  insert,
  link,
  linkKey,
  linkProblem,
  mainKeys,
  moveInto,
  place,
  remove,
  through,
  unlink,
} from "./flow.mjs";
import { bpmBest, keyRelation } from "./rules.mjs";
import { describe } from "./music.mjs";
import { TrackPicker } from "./track-picker";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const curve = (x1, y1, x2, y2) => {
  const bend = Math.max(50, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
};
const wire = (a, b) =>
  curve(a.x + cardWidth, a.y + cardHeight / 2, b.x - 7, b.y + cardHeight / 2);

// The tempo and key change from one track to the next.
function change(a, b) {
  const tempo = bpmBest(a.bpm, b.bpm);
  const relation = keyRelation(a.key, b.key);
  const ratio = { 2: "2× ", 0.5: "½× ", 1.5: "3:2 ", 0.75: "3:4 " };
  return {
    tempo: tempo
      ? (tempo.factor === 1
          ? ""
          : (ratio[tempo.factor] ?? (tempo.factor < 1 ? "2:3 " : "4:3 "))) +
        (tempo.pct > 0 ? "+" : "") +
        tempo.pct.toFixed(1).replace("-", "−") +
        "%"
      : "BPM ?",
    key: relation === "unknown" ? "Key ?" : `${a.key}→${b.key}`,
    // Beyond 8% is a stretch for a pitch fader; a clash can still work.
    farTempo: !!tempo && Math.abs(tempo.pct) > 8,
    farKey: relation === "clash",
  };
}

function LinkLabel({ id, a, b, from, to, onSelect }) {
  const { setModal } = useApp();
  const c = useMemo(() => change(from, to), [from, to]);
  return (
    <button
      type="button"
      className="flow-label"
      data-link={id}
      style={{
        left: (a.x + cardWidth + b.x - 7) / 2,
        top: (a.y + b.y + cardHeight) / 2,
      }}
      aria-label={`Preview ${from.title} into ${to.title}: tempo ${c.tempo}, key ${c.key}`}
      title={"Preview this transition\n" + describe(from, to)}
      // Reaching a link with the keyboard selects it, so it can be edited too.
      onFocus={(e) => e.target.matches(":focus-visible") && onSelect()}
      onClick={() => {
        onSelect();
        setModal({ type: "preview", a: from, b: to, audition: true });
      }}
    >
      <span className={c.farTempo ? "far" : undefined}>{c.tempo}</span>
      <span className={c.farKey ? "far" : undefined}>{c.key}</span>
    </button>
  );
}

function Card({ node, track, state, number, onLink, onEnter }) {
  const { playing, selected, toggle, openTrackMenu } = useApp();
  const active = playing && selected?.id === track.id;
  return (
    <div
      className={"flow-card" + state + (active ? " sounding" : "")}
      data-node={node.key}
      data-track-id={track.id}
      onContextMenu={(event) => openTrackMenu(event, track)}
      role="group"
      tabIndex={0}
      aria-label={
        track.title +
        (number ? `, main path ${number}` : "") +
        (state.includes(" picked") ? ", selected" : "")
      }
      style={{
        width: cardWidth,
        height: cardHeight,
        transform: `translate(${node.x}px,${node.y}px)`,
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        onEnter(e);
      }}
    >
      <div className="flow-cover">
        <Art t={track} />
        <Button
          icon={active ? Pause : Play}
          size={15}
          label={(active ? "Pause " : "Play ") + track.title}
          onClick={() => toggle(track)}
        />
      </div>
      <div className="flow-text" title={`${track.title}\n${track.artist}`}>
        <strong>{track.title}</strong>
        <small>{track.artist || "Unknown artist"}</small>
        <span>
          {track.bpm || "—"} BPM <KeyTag t={track} />
        </span>
      </div>
      {number > 0 && <b>{number}</b>}
      <button
        type="button"
        className="flow-handle"
        aria-label={`Link ${track.title} to another track`}
        title="Drag to another track to link it, or click and then choose one"
        onClick={(e) => {
          // Pointer presses are handled by the stage; this is the keyboard's.
          if (e.detail === 0) onLink();
        }}
      />
    </div>
  );
}

export function FlowView({ list, open, setOpen, arrangeRef }) {
  const {
    byId,
    saveFlow,
    setModal,
    notify,
    pickerField,
    select,
    setFlowNext,
    addNext,
  } = useApp();
  const flow = list.flow;
  const [past, setPast] = useState([]);
  const [future, setFuture] = useState([]);
  const [picks, setPicks] = useState([]);
  const [line, setLine] = useState(null); // the selected link
  const [linking, setLinking] = useState(null); // { from, x, y } while linking
  const [drag, setDrag] = useState(null); // { keys, dx, dy } while moving cards
  const [target, setTarget] = useState(null); // what a drop would land on
  const [focus, setFocus] = useState(false);
  const [camera, setCamera] = useState(null);
  const [size, setSize] = useState({ w: 600, h: 440 });
  const stage = useRef(null);
  const gesture = useRef(null);
  const cancelledPointer = useRef(null);
  useLayoutEffect(() => {
    function cancel(event) {
      const active = gesture.current;
      if (!active || (event.type === "keydown" && event.key !== "Escape")) return;
      if (event.type === "keydown") event.preventDefault();
      gesture.current = null;
      cancelledPointer.current = active.id;
      if (stage.current?.hasPointerCapture(active.id)) stage.current.releasePointerCapture(active.id);
      setTarget(null);
      setLinking(null);
      setDrag(null);
      setCamera(active.view);
    }
    const finishDrop = ({ detail }) => { if (!detail.active) setTarget(null); };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", cancel, true);
    window.addEventListener("srava-drag", finishDrop);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("srava-drag", finishDrop);
    };
  }, []);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  const main = useMemo(() => mainKeys(flow), [flow]);
  const mainLinks = useMemo(
    () => new Set(main.slice(1).map((k, i) => linkKey([main[i], k]))),
    [main],
  );
  const nodes = useMemo(
    () =>
      new Map(
        flow.nodes
          .filter((n) => byId.has(n.id))
          .map((n) => [
            n.key,
            drag?.keys.includes(n.key)
              ? { ...n, x: n.x + drag.dx, y: n.y + drag.dy }
              : n,
          ]),
      ),
    [flow, byId, drag],
  );
  const picked = picks.filter((k) => nodes.has(k));
  const chosen =
    line && flow.links.find((l) => linkKey(l) === line) ? line : null;
  const chosenLink = chosen && flow.links.find((l) => linkKey(l) === chosen);

  function fit(flow) {
    if (!flow.nodes.length) return { x: 0, y: 0, z: 1 };
    const xs = flow.nodes.map((n) => n.x),
      ys = flow.nodes.map((n) => n.y);
    const left = Math.min(...xs),
      right = Math.max(...xs) + cardWidth,
      top = Math.min(...ys),
      bottom = Math.max(...ys) + cardHeight;
    return {
      x: (left + right) / 2,
      y: (top + bottom) / 2,
      z: clamp(
        Math.min(
          (size.w - 70) / (right - left),
          (size.h - 150) / (bottom - top),
        ),
        0.05,
        1,
      ),
    };
  }
  const view = camera ?? fit(flow);
  const { x, y, z } = view;
  function world(clientX, clientY) {
    const rect = stage.current.getBoundingClientRect();
    return {
      x: (clientX - rect.left - size.w / 2) / z + x,
      y: (clientY - rect.top - size.h / 2) / z + y,
    };
  }
  function zoom(factor, dx = 0, dy = 0) {
    const next = clamp(z * factor, 0.05, 2);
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

  function arrangeTracks() {
    commit(arrange(flow));
    setCamera(null);
  }
  useImperativeHandle(arrangeRef, () => arrangeTracks);

  function commit(next) {
    if (next === flow) return;
    setPast([...past.slice(-99), flow]);
    setFuture([]);
    setLine(null);
    setLinking(null);
    // Stay put once editing starts, so nothing shifts under the pointer.
    setCamera(view);
    saveFlow(list, next);
  }
  function step(from, setFrom, to, setTo) {
    if (!from.length) return;
    setFrom(from.slice(0, -1));
    setTo([...to, flow]);
    setLine(null);
    setLinking(null);
    setCamera(view);
    saveFlow(list, from.at(-1));
  }
  const undo = () => step(past, setPast, future, setFuture);
  const redo = () => step(future, setFuture, past, setPast);

  // Save tracks added by a drop or the picker, select them and bring them into view.
  function addTo(next) {
    const before = new Set(flow.nodes.map((n) => n.key));
    const added = next.nodes.filter((n) => !before.has(n.key));
    commit(next);
    setPicks(added.map((n) => n.key));
    const last = added.at(-1);
    if (!last) return;
    const sx = (last.x + cardWidth / 2 - x) * z,
      sy = (last.y + cardHeight / 2 - y) * z;
    if (
      Math.abs(sx) > size.w / 2 - (cardWidth / 2) * z ||
      Math.abs(sy) > size.h / 2 - cardHeight * z
    )
      setCamera({ x: last.x + cardWidth / 2, y: last.y + cardHeight / 2, z });
  }
  function pickTrack(id) {
    if (chosenLink) addTo(insert(flow, chosenLink, [id]));
    else if (picked.length === 1) addTo(branch(flow, picked[0], [id]));
    else if (!flow.nodes.length)
      addTo(place(flow, [id], -cardWidth / 2, -cardHeight / 2));
    else addTo(addLoose([id], x - cardWidth / 2, y - cardHeight / 2));
  }
  const addLoose = (ids, px, py) => place(flow, ids, px, py);
  function drop(ids, at, e) {
    const known = ids.filter((id) => byId.has(id));
    if (!known.length) return;
    if (at?.node) addTo(branch(flow, at.node, known));
    else if (at?.link)
      addTo(
        insert(
          flow,
          flow.links.find((l) => linkKey(l) === at.link),
          known,
        ),
      );
    else {
      const p = world(e.clientX, e.clientY);
      addTo(addLoose(known, p.x - cardWidth / 2, p.y - cardHeight / 2));
    }
    stage.current.focus({ preventScroll: true });
  }
  // The card or link under the pointer, looking past the cards being moved.
  function under(e, skip = []) {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!stage.current.contains(el)) return null;
      const node = el.closest("[data-node]")?.dataset.node;
      if (node && !skip.includes(node)) return { node };
      if (el.dataset.link) return { link: el.dataset.link };
    }
    return null;
  }
  // The link a single moved card would drop into, if it isn't already part of it.
  function linkUnder(e, g) {
    const at = g.keys.length === 1 ? under(e, g.keys)?.link : null;
    const on = at && flow.links.find((l) => linkKey(l) === at);
    return on && !on.includes(g.key) ? on : null;
  }
  const same = (a, b) => a?.node === b?.node && a?.link === b?.link;
  const aim = (at) => setTarget((old) => (same(old, at) ? old : at));

  function connect(from, to) {
    setLinking(null);
    const problem = linkProblem(flow, from, to);
    if (problem) notify(problem);
    else commit(link(flow, from, to));
  }
  function pick(key, more) {
    setLine(null);
    if (more)
      setPicks(
        picked.includes(key)
          ? picked.filter((k) => k !== key)
          : [...picked, key],
      );
    else {
      setPicks([key]);
      select(byId.get(nodes.get(key).id));
    }
  }

  function start(e) {
    if (e.button !== 0 || gesture.current) return;
    cancelledPointer.current = null;
    const handle = e.target.closest(".flow-handle");
    if (e.target.closest("button") && !handle) return;
    const key = e.target.closest("[data-node]")?.dataset.node;
    const wireKey = e.target.dataset.link;
    stage.current.setPointerCapture(e.pointerId);
    gesture.current = {
      id: e.pointerId,
      type: handle ? "link" : key ? "card" : wireKey ? "wire" : "pan",
      key: key ?? wireKey,
      x: e.clientX,
      y: e.clientY,
      view,
      moved: false,
    };
  }
  function motion(e) {
    // After a drag and drop, WebKit can report the next press as a move.
    if (!gesture.current && e.button === 0 && (e.buttons & 1) && cancelledPointer.current !== e.pointerId) return start(e);
    const g = gesture.current;
    if (linking && (!g || g.type === "link")) {
      setLinking({ ...linking, ...world(e.clientX, e.clientY) });
      const at = under(e, [linking.from]);
      aim(at?.node ? at : null);
    }
    if (!g || g.id !== e.pointerId) return;
    if (!g.moved) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
      g.moved = true;
      if (g.type === "link") {
        setLinking({ from: g.key, ...world(e.clientX, e.clientY) });
        return;
      }
      if (g.type === "card") {
        g.keys = picked.includes(g.key) ? picked : [g.key];
        if (!picked.includes(g.key)) setPicks([g.key]);
        setLine(null);
      }
    }
    const dx = (e.clientX - g.x) / g.view.z,
      dy = (e.clientY - g.y) / g.view.z;
    if (g.type === "card") {
      setDrag({ keys: g.keys, dx, dy });
      const on = linkUnder(e, g);
      aim(on ? { link: linkKey(on) } : null);
    } else if (g.type !== "link")
      setCamera({ ...g.view, x: g.view.x - dx, y: g.view.y - dy });
  }
  function end(e) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    setTarget(null);
    setDrag(null);
    if (e.type !== "pointerup") {
      if (g.type === "link") setLinking(null);
      return;
    }
    if (!g.moved) {
      // Clicking anywhere on the other card finishes a link, its handle included.
      if (linking && g.type !== "wire" && g.key && g.key !== linking.from)
        connect(linking.from, g.key);
      else if (g.type === "link")
        setLinking(
          linking ? null : { from: g.key, ...world(e.clientX, e.clientY) },
        );
      else if (g.type === "card")
        pick(g.key, e.ctrlKey || e.metaKey || e.shiftKey);
      else {
        setLinking(null);
        setPicks([]);
        setLine(g.type === "wire" ? g.key : null);
      }
      return;
    }
    if (g.type === "link") {
      const at = under(e, [g.key]);
      if (at?.node) connect(g.key, at.node);
      else setLinking(null);
    } else if (g.type === "card") {
      const dx = (e.clientX - g.x) / g.view.z,
        dy = (e.clientY - g.y) / g.view.z;
      const moved = shift(g.keys, dx, dy);
      const on = linkUnder(e, g);
      commit(on ? moveInto(moved, g.key, on) : moved);
    }
  }
  const shift = (keys, dx, dy) => ({
    ...flow,
    nodes: flow.nodes.map((n) =>
      keys.includes(n.key)
        ? { ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) }
        : n,
    ),
  });
  function erase() {
    if (chosenLink) commit(unlink(flow, ...chosenLink));
    else if (picked.length) commit(remove(flow, picked));
    else return;
    // The focused card may be gone; keep the keyboard on the flow.
    stage.current.focus({ preventScroll: true });
  }
  function keys(e) {
    if (e.defaultPrevented) return;
    if (e.key === "Escape" && (linking || picked.length || chosen)) {
      e.preventDefault();
      setLinking(null);
      setTarget(null);
      if (!linking) {
        setPicks([]);
        setLine(null);
      }
    }
    if (e.target.closest("button") || e.ctrlKey || e.metaKey) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      erase();
    }
    const arrow = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[e.key];
    if (arrow && picked.length) {
      e.preventDefault();
      const by = e.shiftKey ? 80 : 16;
      commit(shift(picked, arrow[0] * by, arrow[1] * by));
    }
  }
  // Undo works wherever the focus is, except while typing or in a dialog.
  useEffect(() => {
    const key = (e) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.altKey ||
        document.querySelector("dialog[open]") ||
        e.target.closest?.("input,textarea,select,[contenteditable=true]")
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "z" || k === "y") {
        e.preventDefault();
        if (k === "y" || e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function browse() {
    setOpen(true);
    requestAnimationFrame(() => pickerField.current?.focus());
  }

  const trackAt = (key) => byId.get(nodes.get(key)?.id);
  const before = chosenLink
    ? trackAt(chosenLink[0])
    : picked.length === 1
      ? trackAt(picked[0])
      : undefined;
  const after = chosenLink ? trackAt(chosenLink[1]) : undefined;
  const from = linking && nodes.get(linking.from);
  const middle = chosenLink && {
    a: nodes.get(chosenLink[0]),
    b: nodes.get(chosenLink[1]),
  };
  // The basket ranks its tracks for the one selected card, and adds after it.
  const anchor = picked.length === 1 ? before?.id : undefined;
  useEffect(() => setFlowNext(anchor ?? null), [anchor]);
  useEffect(() => () => setFlowNext(null), []);
  useEffect(() => {
    addNext.current = pickTrack;
    return () => (addNext.current = null);
  });
  // The route through a selected card or link, when it leaves the main path.
  const stops = chosenLink ?? (picked.length === 1 ? picked : null);
  const route = useMemo(() => {
    if (!stops) return null;
    const next = through(flow, stops);
    const keys = mainKeys(next);
    // A card with no links can't be on a route while others have them.
    if (!stops.every((k) => keys.includes(k)) || keys.join() === main.join())
      return null;
    const tracks = keys
      .map((k) => byId.get(flow.nodes.find((n) => n.key === k).id))
      .filter(Boolean);
    return {
      next,
      tracks,
      links: new Set(keys.slice(1).map((k, i) => linkKey([keys[i], k]))),
    };
  }, [flow, byId, main, stops?.join()]);
  const hint = linking
    ? "Choose the track it leads to. Esc cancels."
    : !flow.nodes.length
      ? "Drag tracks here from the basket"
      : null;
  return (
    <div className={"set-board flow-board" + (focus ? " expanded" : "")}>
      <div
        className={"set-stage" + (linking ? " linking" : "")}
        ref={stage}
        role="region"
        aria-label="Flow"
        tabIndex={0}
        onKeyDown={keys}
        onPointerDown={start}
        onPointerMove={motion}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        data-drop-zone="flow"
        onDragOver={(e) => {
          if (!hasTracks(e)) return;
          e.preventDefault();
          aim(under(e));
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setTarget(null);
        }}
        onDrop={(e) => {
          const ids = droppedTracks(e);
          if (!ids.length) return;
          e.preventDefault();
          const at = under(e);
          setTarget(null);
          noteDrop("flow");
          drop(ids, at, e);
        }}
        style={{
          backgroundSize:
            22 * Math.max(0.5, z) + "px " + 22 * Math.max(0.5, z) + "px",
          backgroundPosition: `${size.w / 2 - x * z}px ${size.h / 2 - y * z}px`,
        }}
      >
        <div
          className={
            "record-world" +
            (drag ? " dragging" : "") +
            (z < 0.45 ? " distant" : "")
          }
          style={{ transform: `scale(${z}) translate(${-x}px,${-y}px)` }}
        >
          <svg className="set-links flow-links" width="1" height="1">
            <defs>
              {["main", "side"].map((id) => (
                <marker
                  key={id}
                  id={"flow-tip-" + id}
                  className={id}
                  markerWidth="8"
                  markerHeight="8"
                  refX="6"
                  refY="4"
                  orient="auto"
                >
                  <path d="M1 1L6 4L1 7" />
                </marker>
              ))}
            </defs>
            {flow.links.map((l) => {
              const id = linkKey(l),
                a = nodes.get(l[0]),
                b = nodes.get(l[1]);
              if (!a || !b) return null;
              const kind = mainLinks.has(id) ? "main" : "side";
              const d = wire(a, b);
              return (
                <g
                  key={id}
                  className={
                    kind +
                    (route?.links.has(id) ? " route" : "") +
                    (chosen === id ? " picked" : "") +
                    (target?.link === id ? " target" : "")
                  }
                >
                  <path className="hit" data-link={id} d={d} />
                  <path
                    className="wire"
                    d={d}
                    markerEnd={`url(#flow-tip-${kind})`}
                  />
                </g>
              );
            })}
            {from && (
              <path
                className="wire draft"
                d={curve(
                  from.x + cardWidth,
                  from.y + cardHeight / 2,
                  linking.x,
                  linking.y,
                )}
              />
            )}
          </svg>
          {[...nodes.values()].map((n) => (
            <Card
              key={n.key}
              node={n}
              track={byId.get(n.id)}
              number={main.indexOf(n.key) + 1}
              state={
                (picked.includes(n.key) ? " picked" : "") +
                (drag?.keys.includes(n.key) ? " moving" : "") +
                (target?.node === n.key ? " target" : "") +
                (linking?.from === n.key ? " source" : "")
              }
              onLink={() =>
                setLinking({
                  from: n.key,
                  x: n.x + cardWidth + 60,
                  y: n.y + cardHeight / 2,
                })
              }
              onEnter={(e) =>
                linking
                  ? connect(linking.from, n.key)
                  : pick(n.key, e.ctrlKey || e.metaKey || e.shiftKey)
              }
            />
          ))}
          {flow.links.map((l) => {
            const a = nodes.get(l[0]),
              b = nodes.get(l[1]);
            return (
              a &&
              b && (
                <LinkLabel
                  key={linkKey(l)}
                  id={linkKey(l)}
                  a={a}
                  b={b}
                  from={byId.get(a.id)}
                  to={byId.get(b.id)}
                  onSelect={() => {
                    setPicks([]);
                    setLine(linkKey(l));
                  }}
                />
              )
            );
          })}
          {middle?.a && middle?.b && !drag && (
            <div
              className="flow-link-tools"
              style={{
                left: (middle.a.x + cardWidth + middle.b.x - 7) / 2,
                top: (middle.a.y + middle.b.y + cardHeight) / 2,
              }}
            >
              <Button
                icon={Plus}
                size={15}
                label="Insert a track here"
                onClick={browse}
              />
              <Button
                icon={X}
                size={15}
                label="Delete this link"
                onClick={erase}
              />
            </div>
          )}
        </div>
        <div className="board-tools">
          <Button
            icon={Undo2}
            label="Undo"
            disabled={!past.length}
            onClick={undo}
          />
          <Button
            icon={Redo2}
            label="Redo"
            disabled={!future.length}
            onClick={redo}
          />
          <Button
            icon={Network}
            label="Arrange tracks"
            disabled={!flow.nodes.length}
            onClick={arrangeTracks}
          />
          <Button
            icon={Trash2}
            label={chosen ? "Delete this link" : "Remove selected tracks"}
            disabled={!chosen && !picked.length}
            onClick={erase}
          />
          <Button
            icon={RotateCcw}
            label="Reset flow"
            disabled={!flow.nodes.length}
            onClick={() =>
              setModal({
                type: "confirm",
                title: "Reset this flow?",
                msg: "Remove all tracks from this flow. The tracks stay in your library.",
                run: () => commit({ nodes: [], links: [] }),
              })
            }
          />
          <Button
            icon={ListPlus}
            label="Save main path as playlist"
            disabled={!main.length}
            onClick={() =>
              setModal({
                type: "create",
                kind: "playlist",
                ids: list.chapters[0].ids,
                name: list.name,
              })
            }
          />
          <Button
            icon={focus ? Minimize2 : Maximize2}
            label={focus ? "Exit focus view" : "Focus view"}
            onClick={() => setFocus(!focus)}
          />
          {!open && (
            <Button className="primary add-record" icon={Plus} onClick={browse}>
              Add track
            </Button>
          )}
        </div>
        <div className="board-footer">
          <Button icon={Minus} label="Zoom out" onClick={() => zoom(0.8)} />
          <button onClick={() => setCamera({ ...view, z: 1 })}>
            {Math.round(z * 100)}%
          </button>
          <Button icon={Plus} label="Zoom in" onClick={() => zoom(1.25)} />
          <Button
            icon={Focus}
            label="Fit flow"
            onClick={() => setCamera(null)}
          />
        </div>
        <div className={"board-hint flow-hint" + (!flow.nodes.length ? " empty-flow" : "")} role="status">
          {hint && (
            <>
              <Spline size={!flow.nodes.length ? 28 : 14} aria-hidden="true" />
              {!flow.nodes.length ? <div><strong>Start your set</strong><p><span>{hint}</span>{open ? " or select a track in Add tracks." : "."}</p></div> : hint}
            </>
          )}
        </div>
        {route && !drag && !linking && (
          <div className="flow-route" role="group" aria-label="Selected route">
            <span>
              This route: {route.tracks.length} tracks · {total(route.tracks)}
            </span>
            <Button onClick={() => commit(route.next)}>Make main path</Button>
            <Button
              onClick={() =>
                setModal({
                  type: "create",
                  kind: "playlist",
                  ids: route.tracks.map((t) => t.id),
                  name: list.name,
                })
              }
            >
              Save as playlist
            </Button>
          </div>
        )}
      </div>
      {open && (
        <TrackPicker
          title={
            chosenLink
              ? "Insert a track"
              : before
                ? "Next option"
                : "Add tracks"
          }
          ids={noTracks}
          before={before}
          after={after}
          add={pickTrack}
          close={() => {
            setOpen(false);
            requestAnimationFrame(() =>
              stage.current?.querySelector(".add-record")?.focus(),
            );
          }}
        />
      )}
    </div>
  );
}
// A track can be used more than once in a flow, so the picker hides nothing.
const noTracks = [];
