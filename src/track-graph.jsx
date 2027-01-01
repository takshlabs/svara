import { extendSelection } from "./workspace.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  RotateCcw,
} from "lucide-react";
import { Plus } from "./brand/icons";
import { onePerSong } from "./copies.mjs";
import { canvasPalette, Button, KeyTag, useApp } from "./common";
import {
  canvasContext,
  FieldSelect,
  PlayTrack,
  SelectedTrack,
  SmallArt,
  useSize,
} from "./explore-ui";
import { compareTracks, relation, signed, tempoNote } from "./discovery.mjs";

const colors = {
  same: "var(--accent)",
  compatible: "var(--success)",
  other: "var(--secondary)",
};

function graphNodes(candidates, width, height, radar) {
  const cx = width / 2,
    cy = height / 2;
  const compact = width <= 600;
  const x = Math.max(34, cx - (width <= 420 ? 40 : compact ? 68 : 94)),
    y = Math.max(52, cy - 34);
  return candidates.map((candidate, i) => {
    // Spread the highest ranks across the canvas to keep their labels distinct.
    const order =
      candidates.length % 4 === 0
        ? ((i % 2) * candidates.length) / 2 + Math.floor(i / 2)
        : i;
    const slot = compact ? Math.round((order * 8) / candidates.length) : order;
    const angle =
      (slot * 2 * Math.PI) / (compact ? 8 : candidates.length) - Math.PI / 2;
    // The same three radii are used to paint the tempo guides.
    if (radar && !compact) {
      const edge = Math.max(1, Math.min(cx - 120, cy - 48));
      const shift = Math.abs(candidate.shift ?? 0.05);
      const ratio = 0.58 + 0.42 * Math.min(1, shift / 0.05);
      return { candidate, x: cx + Math.cos(angle) * edge * ratio, y: cy + Math.sin(angle) * edge * ratio };
    }
    const radius = 0.81 + (0.19 * (100 - candidate.score)) / 100;
    const horizontal = Math.cos(angle);
    const vertical = Math.sin(angle);
    return {
      candidate,
      x: cx + (compact ? Math.round(horizontal) * x : horizontal * x * radius),
      y: cy + vertical * y * (compact ? 0.9 : radius),
    };
  });
}
function beamBetween(cx, cy, x, y) {
  const dx = x - cx;
  const dy = y - cy;
  const mx = cx + dx / 2 - dy * 0.1;
  const my = cy + dy / 2 + dx * 0.1;
  return {
    controlX: mx,
    controlY: my,
    badgeX: (cx + mx * 6 + x) / 8,
    badgeY: (cy + my * 6 + y) / 8,
  };
}

function drawNetwork(c, width, height, nodes, active, hover, radar) {
  const { accent, success, secondary, ink } = canvasPalette();
  const palette = { same: accent, compatible: success, other: secondary };
  const cx = width / 2,
    cy = height / 2;
  c.setLineDash([2, 4]);
  const edge = radar && width > 600 ? Math.max(1, Math.min(cx - 120, cy - 48)) : Math.min(cx, cy);
  const rings = radar ? [[0.58, accent + "40"], [0.748, ink + "28"], [1, ink + "22"]] : [
    [0.48, accent + "55"],
    [0.82, ink + "32"],
  ];
  for (const [ratio, color] of rings) {
    c.beginPath();
    c.arc(cx, cy, edge * ratio, 0, Math.PI * 2);
    c.strokeStyle = color;
    c.stroke();
  }
  c.setLineDash([]);
  for (const { candidate, x, y } of nodes) {
    const id = candidate.track.id;
    const color = radar && id === active ? getComputedStyle(c.canvas).getPropertyValue("--cue-ink").trim() : palette[relation(candidate)];
    c.lineWidth = id === hover || (radar && id === active) ? 1.5 : 1;
    c.strokeStyle = color + (id === hover || (radar && id === active) ? "ef" : "62");
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(x, y);
    c.stroke();
  }
  const selected = nodes.find(({ candidate }) => candidate.track.id === active);
  if (selected && !radar) {
    const { x, y } = selected;
    const { controlX, controlY } = beamBetween(cx, cy, x, y);
    c.beginPath();
    c.moveTo(cx, cy);
    c.bezierCurveTo(controlX, controlY, controlX, controlY, x, y);
    c.strokeStyle = "#1E40FF";
    c.lineWidth = 3;
    c.stroke();
  }
}

export function TrackGraph({ rows }) {
  const { checks, setChecks, look, selected, byId, songOf, graphSeed, setModal } = useApp();
  const starting = byId.get(graphSeed) || selected || rows[0];
  const [anchors, setAnchors] = useState(() => [starting.id]);
  const [candidateId, setCandidate] = useState(null),
    [hover, setHover] = useState(null);
  const [fit, setFit] = useState("all"),
    [energy, setEnergy] = useState("any");
  const anchor = byId.get(anchors.at(-1)) || starting;
  const matches = useMemo(
    () =>
      onePerSong(
        compareTracks(rows, anchor, fit, energy),
        songOf,
        [anchor.id],
        (m) => m.track.id,
      ),
    [rows, anchor, fit, energy, songOf],
  );
  const [matchPage, setMatchPage] = useState(0);
  const [frame, { width, height }] = useSize();
  const MAX_GRAPH =
    width >= 1070 && height >= 640
      ? 16
      : width >= 830 && height >= 515
        ? 12
        : 8;
  const lastPage = Math.max(0, Math.ceil(matches.length / MAX_GRAPH) - 1);
  const chosenIndex = matches.findIndex((m) => m.track.id === candidateId);
  const activePage =
    chosenIndex >= 0
      ? Math.floor(chosenIndex / MAX_GRAPH)
      : Math.min(matchPage, lastPage);
  const startIndex = activePage * MAX_GRAPH;
  const graphMatches = matches.slice(startIndex, startIndex + MAX_GRAPH);
  const active =
    graphMatches.find((m) => m.track.id === candidateId) || graphMatches[0];
  const canvas = useRef(null);
  const radar = ["srava", "srava-light"].includes(look.style);
  const nodes = graphNodes(graphMatches, width, height, radar);
  const activeId = active?.track.id;
  const activeNode = nodes.find(({ candidate }) => candidate.track.id === activeId);
  const beam = activeNode && beamBetween(width / 2, height / 2, activeNode.x, activeNode.y);
  useEffect(() => {
    if (!canvas.current || !width || !height) return;
    drawNetwork(
      canvasContext(canvas.current, width, height),
      width,
      height,
      nodes,
      activeId,
      hover,
      radar,
    );
  }, [width, height, matches, activeId, hover, activePage, look]);
  function pin(id) {
    setAnchors((prev) => [...prev, id].slice(-24));
    setMatchPage(0);
    setCandidate(null);
    setHover(null);
  }
  function back() {
    setAnchors((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setMatchPage(0);
    setCandidate(null);
    setHover(null);
  }
  function choose(e,id) {
    if (e.shiftKey || e.metaKey || e.ctrlKey)
      setChecks(extendSelection(checks, matches.map(m=>m.track.id), activeId, id, e));
    else setChecks([]);
    setCandidate(id);
  }
  function pageTo(index) {
    setCandidate(null);
    setHover(null);
    setMatchPage(index);
  }
  return (
    <div className="explorer graph-explorer">
      <section className="explore-main" aria-label="Track graph workspace">
        <div className="explore-toolbar">
          <FieldSelect
            label="Compatibility"
            value={fit}
            options={[
              ["all", "Best overall"],
              ["key", "Compatible keys"],
              ["tempo", "Within 3% BPM"],
            ]}
            onChange={(value) => {
              setFit(value);
              pageTo(0);
            }}
          />
          <FieldSelect
            label="Energy"
            value={energy}
            options={[
              ["any", "Any direction"],
              ["rise", "Build"],
              ["steady", "Hold"],
              ["fall", "Release"],
            ]}
            onChange={(value) => {
              setEnergy(value);
              pageTo(0);
            }}
          />
          <div className="explore-grow" />
          {anchors.length > 1 && (
            <Button icon={ArrowLeft} label="Back to previous anchor" onClick={back}>
              Back
            </Button>
          )}
        </div>
        <div
          className="graph-canvas"
          ref={frame}
          aria-label="Top transition matches"
        >
          <canvas ref={canvas} aria-hidden="true" />
          {!radar && width > 0 && beam && (
            <span
              className="graph-beam-match"
              style={{ left: beam.badgeX, top: beam.badgeY }}
              aria-hidden="true"
            >
              {active.score}%
            </span>
          )}
          <div
            className="graph-anchor"
            title={anchor.title + " · " + anchor.artist}
          >
            <div className="graph-anchor-art">
              {!radar && <SmallArt track={anchor} />}
            </div>
            <div className="graph-anchor-name">
              <strong>{anchor.title}</strong>
              <small>{anchor.key || "—"}</small>
            </div>
          </div>
          {!!width &&
            !!height &&
            nodes.map(({ candidate: m, x, y }) => {
              const id = m.track.id;
              return (
                <button
                  key={id}
                  className={"graph-node " + (activeId === id ? "current" : "")}
                  style={{
                    left: `${(x * 100) / width}%`,
                    top: `${(y * 100) / height}%`,
                    "--node-color": colors[relation(m)],
                  }}
                  aria-label={
                    "Inspect " +
                    m.track.title +
                    ", match " +
                    m.score +
                    " out of 100"
                  }
                  data-side={Math.abs(x - width / 2) < 1 ? (y < height / 2 ? "top" : "bottom") : x < width / 2 ? "left" : "right"}
                  aria-pressed={activeId === id}
                  title={m.track.title + " · " + tempoNote(m)}
                  onMouseEnter={() => setHover(id)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(id)}
                  onBlur={() => setHover(null)}
                  data-track-id={id} data-checked={checks.includes(id)} onClick={e => choose(e,id)}
                >
                  <span className="graph-node-art">
                    {!radar && <SmallArt track={m.track} />}
                  </span>
                  <span className="graph-node-copy">
                    <strong className="graph-node-title">
                      {m.track.title}
                    </strong>
                    <small>
                      <span>
                        {m.track.key || "—"} · {!radar && tempoNote(m) + " · "}
                      </span>
                      {m.score}{radar && "%"}
                    </small>
                  </span>
                </button>
              );
            })}
        </div>
        <div className="explore-status graph-status">
          {Object.entries(colors).map(([key, color], i) => (
            <span key={key}>
              <i style={{ background: color }} />
              {["Same key", "Compatible", "Other keys"][i]}
            </span>
          ))}
          {radar && width > 600 && <span className="ring-label">Tempo shift · 0 / ±2 / ±5%+</span>}
          <span className="score-help" title="Match scores are out of 100">
            {matches.length
              ? `${startIndex + 1}–${startIndex + graphMatches.length} of ${matches.length.toLocaleString()}`
              : "No ranked matches"}
          </span>
        </div>
      </section>
      <aside
        className="explore-rail graph-rail"
        aria-label="Transition details"
      >
        <div className="explore-rail-header">
          <div>
            <h2>Transition matches</h2>
          </div>
          {matches.length > MAX_GRAPH && (
            <div className="graph-pager">
              <Button
                icon={ArrowLeft}
                size={14}
                label="Previous matches"
                disabled={activePage === 0}
                onClick={() => pageTo(activePage - 1)}
              />
              <Button
                icon={ArrowRight}
                size={14}
                label="More matches"
                disabled={activePage === lastPage}
                onClick={() => pageTo(activePage + 1)}
              />
            </div>
          )}
        </div>
        <div className="anchor-strip">
          <SmallArt track={anchor} />
          <span className="explore-row-name">
            <strong>{anchor.title}</strong>
            <small>
              {anchor.bpm || "—"} BPM · Energy {anchor.energy}
            </small>
          </span>
          <KeyTag t={anchor} />
          <PlayTrack
            track={anchor}
            label={"Audition anchor " + anchor.title}
            size={14}
          />
        </div>
        {active ? (
          <>
            <SelectedTrack track={active.track} label="Selected match" actions={
              <div className="graph-actions" role="group" aria-label="Selected match actions">
                <Button
                  className="primary"
                  onClick={() => setModal({ type: "preview", a: anchor, b: active.track })}
                >
                  Preview transition
                </Button>
                <PlayTrack
                  label={"Audition " + active.track.title}
                  track={active.track}
                />
                <Button
                  icon={ArrowUpRight}
                  size={15}
                  label="Use selected track as anchor"
                  onClick={() => pin(active.track.id)}
                />
                <Button
                  icon={Plus}
                  size={15}
                  label={"Add " + active.track.title + " to a set"}
                  onClick={(e) => setModal({ type: "add", anchor: e.currentTarget, ids: [active.track.id] })}
                />
              </div>
            }>
              <div className="transition-reasons">
                <span>
                  <small>Score</small>
                  <strong>
                    {active.score}
                    <em> /100</em>
                  </strong>
                </span>
                <span>
                  <small>Harmony</small>
                  <strong>{active.why}</strong>
                </span>
                <span>
                  <small>Tempo shift</small>
                  <strong>{tempoNote(active)}</strong>
                </span>
                <span>
                  <small>Energy change</small>
                  <strong>{signed(active.delta)}</strong>
                </span>
              </div>
            </SelectedTrack>
            <div
              className="explore-track-list"
              tabIndex={0}
              aria-label="Browse transition matches"
            >
              {graphMatches.map((m) => (
                <button
                  key={m.track.id}
                  aria-pressed={active.track.id === m.track.id}
                  className={
                    "explore-track-row " +
                    (active.track.id === m.track.id ? "chosen" : "")
                  }
                  data-track-id={m.track.id} data-checked={checks.includes(m.track.id)} onClick={e => choose(e,m.track.id)}
                >
                  <SmallArt track={m.track} />
                  <span className="explore-row-name">
                    <strong>{m.track.title}</strong>
                    <small>
                      {m.why} · {tempoNote(m)}
                    </small>
                  </span>
                  <b style={{ color: colors[relation(m)] }}>{m.score}</b>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="explore-empty">
            <h3>No tracks match</h3>
            <p>Change the search, compatibility, or energy setting.</p>
            <Button
              icon={RotateCcw}
              size={14}
              onClick={() => {
                setFit("all");
                setEnergy("any");
              }}
            >
              Reset match settings
            </Button>
          </div>
        )}
      </aside>
    </div>
  );
}
