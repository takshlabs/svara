import { useEffect, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  Scan,
  Layers3,
  CircleDot,
  RotateCcw,
  ZoomIn,
  ListPlus,
  Download,
  MousePointer2,
} from "lucide-react";
import { ListMusic } from "./brand/icons";
import { canvasPalette, Button, KeyTag, useApp } from "./common";
import {
  canvasContext,
  FieldSelect,
  SelectedTrack,
  SmallArt,
  useSize,
} from "./explore-ui";
import {
  bucketPoints,
  chartData,
  metrics,
  inRange,
  scaleDomain,
  ticks,
  zoomRange,
} from "./discovery.mjs";

const options = Object.entries(metrics).map(([key, { label }]) => [key, label]);
const count = (n) => n.toLocaleString();
const extent = (a, b) => [Math.min(a, b), Math.max(a, b)];
const inside = (x, y, plot) =>
  x >= plot.left && x <= plot.right && y >= plot.top && y <= plot.bottom;
const tempoZones = [[120, 130], [131, 145], [170, 178]];
const cobalt = "#1E40FF";
const pointBlue = "#8CA2FF";
const clusterRadius = 19;
const markRadius = (size, density) =>
  density && size >= 4 ? (size >= 80 ? 19 : size >= 24 ? 17 : 14) : size > 1 ? 4 : 3.5;

function energyOffset(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash, 31) + id.charCodeAt(i);
  return ((hash >>> 0) % 361 - 180) / 1000;
}

function mapMarks(points, project, plot, density) {
  const buckets = bucketPoints(points, project, density ? 10 : 4);
  if (!density) return buckets;

  const clusters = [];
  const isolated = [];
  buckets.sort((a, b) => b.items.length - a.items.length);
  for (const bucket of buckets) {
    const dense = bucket.items.length >= 4;
    if (dense) {
      bucket.x = Math.max(
        plot.left + clusterRadius,
        Math.min(plot.right - clusterRadius, bucket.x),
      );
      bucket.y = Math.max(
        plot.top + clusterRadius,
        Math.min(plot.bottom - clusterRadius, bucket.y),
      );
    }
    const gap = dense ? 2 * clusterRadius + 2 : clusterRadius + 3;
    const cluster = clusters.find(
      (mark) => (mark.x - bucket.x) ** 2 + (mark.y - bucket.y) ** 2 < gap ** 2,
    );
    if (cluster) {
      for (const point of bucket.items) cluster.items.push(point);
    } else if (dense) {
      clusters.push(bucket);
    } else {
      isolated.push(bucket);
    }
  }
  return isolated.concat(clusters);
}

function draw(
  c,
  { width, height },
  plot,
  domain,
  x,
  y,
  buckets,
  marked,
  focus,
  project,
  box,
  density,
) {
  const { left, right, top, bottom } = plot;
  const { ink: text, font } = canvasPalette();
  const selectionColor = cobalt;
  const grid = text + "32";
  c.lineWidth = 1;
  c.font = `11px ${font}`;

  if (x === "bpm") {
    for (const range of tempoZones) {
      const [start] = project(range[0], domain.y[0]);
      const [end] = project(range[1], domain.y[0]);
      const edge = Math.max(left, start);
      const span = Math.min(right, end) - edge;
      if (span <= 0) continue;
      c.fillStyle = cobalt + "12";
      c.fillRect(edge, top, span, bottom - top);
    }
  }
  c.beginPath();
  const xTicks = ticks(domain.x, x, width < 550 ? 5 : 8);
  const yTicks = ticks(domain.y, y, 6);
  c.textBaseline = "top";
  c.textAlign = "center";
  for (const value of xTicks) {
    const [px] = project(value, domain.y[0]),
      xx = Math.round(px) + 0.5;
    c.moveTo(xx, top);
    c.lineTo(xx, bottom);
    c.fillStyle = text;
    c.fillText(metrics[x].format(value), px, bottom + 10);
  }
  c.textBaseline = "middle";
  c.textAlign = "right";
  for (const value of yTicks) {
    const [, py] = project(domain.x[0], value),
      yy = Math.round(py) + 0.5;
    c.moveTo(left, yy);
    c.lineTo(right, yy);
    c.fillStyle = text;
    c.fillText(metrics[y].format(value), left - 11, py);
  }
  c.strokeStyle = grid;
  c.setLineDash([2, 4]);
  c.stroke();
  c.setLineDash([]);
  c.strokeRect(left + 0.5, top + 0.5, right - left, bottom - top);
  c.fillStyle = text;
  c.font = `500 11px ${font}`;
  c.textAlign = "center";
  c.fillText(metrics[x].axis, (left + right) / 2, height - 12);
  c.save();
  c.translate(13, (top + bottom) / 2);
  c.rotate(-Math.PI / 2);
  c.fillText(metrics[y].axis, 0, 0);
  c.restore();

  c.save();
  c.beginPath();
  c.rect(left, top, right - left, bottom - top);
  c.clip();
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.font = `500 10px ${font}`;
  for (const b of buckets) {
    const emphasized = b.items.some((p) => marked.has(p.id));
    const size = b.items.length;
    const cluster = density && size >= 4;
    const color = emphasized ? selectionColor : pointBlue;
    const radius = markRadius(size, density);
    c.beginPath();
    c.arc(b.x, b.y, radius, 0, Math.PI * 2);
    c.fillStyle = cluster
      ? size >= 80 ? "#BBCBFF" : size >= 24 ? "#D3DEFF" : "#E5ECFF"
      : color + (emphasized ? "ff" : marked.size ? "68" : "dc");
    c.fill();
    if (cluster) {
      c.strokeStyle = cobalt;
      c.lineWidth = 1.5;
      c.stroke();
      if (emphasized) {
        c.beginPath();
        c.arc(b.x, b.y, radius - 3, 0, Math.PI * 2);
        c.lineWidth = 1;
        c.stroke();
      }
      c.fillStyle = "#0F172A";
      c.font = '700 10px "JetBrains Mono", monospace';
      c.fillText(count(size), b.x, b.y + 0.5, 2 * radius - 5);
    }
  }
  if (focus) {
    const [fx, fy] = project(focus.a, focus.b, focus);
    if (inside(fx, fy, plot)) {
      c.beginPath();
      c.moveTo(left, fy);
      c.lineTo(right, fy);
      c.moveTo(fx, top);
      c.lineTo(fx, bottom);
      c.setLineDash([3, 4]);
      c.strokeStyle = selectionColor + "70";
      c.stroke();
      c.setLineDash([]);
      c.beginPath();
      c.arc(fx, fy, 9, 0, Math.PI * 2);
      c.fillStyle = selectionColor + "30";
      c.fill();
      c.strokeStyle = selectionColor;
      c.stroke();
      c.beginPath();
      c.arc(fx, fy, 3, 0, Math.PI * 2);
      c.save();
      c.shadowBlur = 12;
      c.shadowColor = selectionColor;
      c.fillStyle = text;
      c.fill();
      c.restore();
    }
  }
  if (box) {
    const [a, b] = box;
    const x = Math.min(a[0], b[0]),
      y = Math.min(a[1], b[1]),
      w = Math.abs(b[0] - a[0]),
      h = Math.abs(b[1] - a[1]);
    c.fillStyle = selectionColor + "20";
    c.fillRect(x, y, w, h);
    c.strokeStyle = selectionColor;
    c.strokeRect(x + 0.5, y + 0.5, w, h);
  }
  c.restore();
}

export function ScatterMap({ rows }) {
  const { checks, setChecks, look, selected, setModal, openGraph } = useApp();
  const [x, setX] = useState("bpm"),
    [y, setY] = useState("energy");
  const [density, setDensity] = useState(true);
  const [zoom, setZoom] = useState(null),
    [emptyBrush, setEmptyBrush] = useState(false),
    [focusId, setFocusId] = useState(null);
  const [hover, setHover] = useState(null),
    [box, setBox] = useState(null);
  const [frame, { width, height }] = useSize();
  const canvas = useRef(null),
    gesture = useRef(null);
  const data = useMemo(() => chartData(rows, x, y), [rows, x, y]);
  const bounds = useMemo(
    () => ({ x: scaleDomain(data, "a", x), y: scaleDomain(data, "b", y) }),
    [data, x, y],
  );
  const domain = zoom || bounds;
  const visible = useMemo(
    () => data.filter((p) => inRange(p, domain)),
    [data, domain],
  );
  const ids = checks.length || emptyBrush ? checks : null;
  function setIds(next) {
    setEmptyBrush(next?.length === 0);
    setChecks(next ?? []);
  }
  function pickPoints(e, points) {
    const group = points.map(p => p.id);
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      const next = new Set(checks);
      for (const id of group) {
        if (!e.shiftKey && next.has(id)) next.delete(id);
        else next.add(id);
      }
      setIds(next.size ? [...next] : null);
    } else setIds(group);
  }
  const marked = useMemo(() => new Set(ids || []), [ids]);
  const selectedPoints = useMemo(
    () => visible.filter((p) => marked.has(p.id)),
    [visible, marked],
  );
  const focus =
    visible.find((p) => p.id === focusId) ||
    (!ids && visible.find((p) => p.id === selected?.id)) ||
    selectedPoints[0] ||
    (!ids && visible[0]);
  const plot = {
    left: 57,
    right: Math.max(58, width - 24),
    top: 31,
    bottom: Math.max(32, height - 53),
  };
  const pw = plot.right - plot.left,
    ph = plot.bottom - plot.top;
  const offset = (metric, value, point) =>
    metric === "energy" && point ? value + energyOffset(point.id) : value;
  const project = (a, b, point) => [
    plot.left + (pw * (offset(x, a, point) - domain.x[0])) / (domain.x[1] - domain.x[0]),
    plot.bottom - (ph * (offset(y, b, point) - domain.y[0])) / (domain.y[1] - domain.y[0]),
  ];
  const unproject = ([a, b]) => [
    domain.x[0] + ((a - plot.left) / pw) * (domain.x[1] - domain.x[0]),
    domain.y[0] + ((plot.bottom - b) / ph) * (domain.y[1] - domain.y[0]),
  ];
  const buckets = useMemo(
    () => mapMarks(visible, project, plot, density),
    [visible, width, height, domain, density, x, y],
  );
  const hovered = hover?.mark;
  const availableZones = useMemo(
    () => x === "bpm" ? tempoZones.map((range) =>
      data.some((point) => inRange(point, { x: range, y: bounds.y }))
    ) : [],
    [data, bounds, x],
  );
  const trackList = useRef(null);
  const browsable = selectedPoints.length ? selectedPoints : visible;
  const [limit, setLimit] = useState(35);
  const choose = (p) => {
    setFocusId(p.id);
    setHover(null);
  };
  function reset() {

    setZoom(null);
    setIds(null);
    setFocusId(null);
    setBox(null);
    setHover(null);
    setLimit(35);
  }
  useEffect(() => reset(), [x, y]);
  useEffect(() => {
    if (!canvas.current || width < 70 || height < 90) return;
    const c = canvasContext(canvas.current, width, height);
    draw(
      c,
      { width, height },
      plot,
      domain,
      x,
      y,
      buckets,
      marked,
      focus || hovered?.items[0],
      project,
      box,
      density,
    );
  }, [
    look,
    width,
    height,
    domain,
    x,
    y,
    buckets,
    marked,
    focus,
    hovered,
    box,
    density,
  ]);

  function cursor(e, clipped = false) {
    const r = e.currentTarget.getBoundingClientRect();
    const p = [e.clientX - r.left, e.clientY - r.top];
    return clipped
      ? [
          Math.max(plot.left, Math.min(plot.right, p[0])),
          Math.max(plot.top, Math.min(plot.bottom, p[1])),
        ]
      : p;
  }
  function nearest([x, y]) {
    let hit = null,
      d = Infinity;
    for (const b of buckets) {
      const delta = (b.x - x) ** 2 + (b.y - y) ** 2;
      if (
        delta <= Math.max(13, markRadius(b.items.length, density)) ** 2 &&
        delta < d
      ) {
        d = delta;
        hit = b;
      }
    }
    return hit;
  }
  function start(e) {
    const p = cursor(e);
    if (e.button !== 0 || !inside(...p, plot)) return;
    setHover(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = p;
  }
  function move(e) {
    const p = cursor(e, !!gesture.current);
    if (gesture.current) {
      if (
        Math.hypot(p[0] - gesture.current[0], p[1] - gesture.current[1]) > 5
      ) {
        setHover(null);
        setBox([gesture.current, p]);
      }
    } else setHover(inside(...p, plot) ? { point: p, mark: nearest(p) } : null);
  }
  function release(e) {
    const first = gesture.current;
    gesture.current = null;
    setBox(null);
    if (!first) return;
    const last = cursor(e, true);
    if (Math.hypot(last[0] - first[0], last[1] - first[1]) > 5) {
      const range = {
        x: extent(first[0], last[0]),
        y: extent(first[1], last[1]),
      };
      const chosen = buckets.filter((mark) => inRange(mark, range)).flatMap((mark) => mark.items);
      pickPoints(e, chosen);
      setFocusId(chosen[0]?.id ?? null);
      setLimit(35);
      return;
    }
    const hit = nearest(last);
    if (hit) {

      pickPoints(e, hit.items);
      choose(hit.items[0]);
      setLimit(35);
    }
  }
  const mapOptions = options.filter(([key]) => key !== x);
  const unknown = rows.length - data.length;
  const coordinate = (metric, value) =>
    metric === "bpm" ? `${value.toFixed(1)} BPM`
      : metric === "energy" ? `Energy ${value.toFixed(2)}`
        : `${metrics[metric].label} ${metrics[metric].format(value)}`;
  // Jitter separates marks on screen. Read track values from the library.
  const single = hovered?.items.length === 1 ? hovered.items[0] : null;
  const reading = single ? [single.a, single.b] : hover && unproject(hover.point);
  return (
    <div className="explorer scatter-explorer">
      <section className="explore-main" aria-label="Scatter map workspace">
        <div className="explore-toolbar">
          <FieldSelect
            label="X axis"
            value={x}
            options={options.filter(([key]) => key !== y)}
            onChange={setX}
          />
          <FieldSelect
            label="Y axis"
            value={y}
            options={mapOptions}
            onChange={setY}
          />
          <div className="explore-grow" />
          <div className="explore-segmented" aria-label="Mark style">
            <Button
              icon={Layers3}
              size={14}
              aria-pressed={density}
              onClick={() => {
                setDensity(true);
                setHover(null);
              }}
            >
              Density
            </Button>
            <Button
              icon={CircleDot}
              size={14}
              aria-pressed={!density}
              onClick={() => {
                setDensity(false);
                setHover(null);
              }}
            >
              Points
            </Button>
          </div>
          <Button
            icon={RotateCcw}
            label="Reset map"
            disabled={!zoom && !ids}
            onClick={reset}
          />
        </div>
        {x === "bpm" && (
          <div className="tempo-zones" role="group" aria-label="Tempo ranges">
            {tempoZones.map((range, index) => (
              <button
                key={range[0]}
                type="button"
                disabled={!availableZones[index]}
                aria-pressed={zoom?.x === range}
                onClick={() => {
                  reset();
                  if (zoom?.x !== range) setZoom({ x: range, y: bounds.y });
                }}
              >
                {range[0]}–{range[1]} BPM
              </button>
            ))}
          </div>
        )}
        <div className="scatter-canvas" ref={frame}>
          <canvas
            ref={canvas}
            aria-label={
              metrics[x].axis + " by " + metrics[y].axis + " scatter plot"
            }
            role="img"
            data-track-id={single?.id}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={() => {
              gesture.current = null;
              setBox(null);
              setHover(null);
            }}
            onPointerLeave={() => {
              if (!gesture.current) setHover(null);
            }}
          />
          {!data.length && (
            <div className="explore-overlay">
              <Crosshair size={23} />
              <h3>No values to plot</h3>
              <p>Select different axes or change the filters.</p>
            </div>
          )}
          {hover && !box && (
            <>
            <div className="map-crosshair" aria-hidden="true" style={{
              inset: `${plot.top}px ${width - plot.right}px ${height - plot.bottom}px ${plot.left}px`,
              "--pointer-x": `${hover.point[0] - plot.left}px`,
              "--pointer-y": `${hover.point[1] - plot.top}px`,
            }} />
            <div
              className="map-tooltip"
              style={{
                left: Math.max(8, Math.min(width - 228, hover.point[0] + 12)),
                top: Math.min(height - 56, Math.max(7, hover.point[1] - 46)),
              }}
            >
              <strong>{coordinate(x, reading[0])} · {coordinate(y, reading[1])} · {count(hovered?.items.length ?? 0)} {hovered?.items.length === 1 ? "track" : "tracks"}</strong>
              {hovered?.items.length === 1 && (
                <small>{hovered.items[0].track.title} · {hovered.items[0].track.artist}</small>
              )}
            </div>
            </>
          )}
        </div>
        <div className="explore-status">
          <span>
            <MousePointer2 size={13} /> Drag to select
          </span>
          <span className="map-count">
            {count(visible.length)} plotted
            {unknown ? " · " + count(unknown) + " missing values" : ""}
          </span>
          <span>
            <i className="scatter-selected" /> Selected
          </span>
          <span>
            <i className="scatter-point" /> Track
          </span>
          {density && (
            <span>
              <i className="scatter-cluster" /> Cluster
            </span>
          )}
        </div>
      </section>
      <aside className="explore-rail" aria-label="Scatter map tracks">
        <div className="explore-rail-header">
          <div>
            <h2>
              {ids
                ? count(selectedPoints.length) + " selected"
                : "Tracks on map"}
            </h2>
          </div>
          {!ids && visible.length > 0 && (
            <Button
              className="browse-map"
              icon={ListMusic}
              onClick={() => {
                trackList.current?.focus({ preventScroll: true });
                trackList.current?.scrollIntoView({ block: "nearest" });
              }}
            >
              Browse {count(visible.length)}
            </Button>
          )}
          {ids && (
            <Button
              icon={Scan}
              label="Clear map selection"
              onClick={() => {

                setIds(null);
                setFocusId(null);
                setLimit(35);
              }}
            />
          )}
        </div>
        {focus && (
          <SelectedTrack
            track={focus.track}
            connect={() => openGraph(focus.track)}
          />
        )}
        {ids && selectedPoints.length > 0 && (
          <div className="brush-actions">
            <Button
              icon={ZoomIn}
              size={15}
              onClick={() => {
                setZoom(zoomRange(selectedPoints, domain, x, y));
                setHover(null);
              }}
            >
              Zoom to selection
            </Button>
            <Button
              icon={Download}
              label="Export map selection"
              onClick={() =>
                setModal({
                  type: "export",
                  name: "Scatter Map selection",
                  ids: selectedPoints.map((p) => p.id),
                })
              }
            />
            <Button
              icon={ListPlus}
              label="Add selected map tracks"
              onClick={() =>
                setModal({ type: "add", ids: selectedPoints.map((p) => p.id) })
              }
            />
          </div>
        )}
        {ids && !selectedPoints.length ? (
          <div className="explore-empty">
            <h3>No tracks in this area</h3>
            <p>Drag again or clear the selection.</p>
          </div>
        ) : (
          <div
            ref={trackList}
            className="explore-track-list"
            tabIndex={0}
            aria-label="Browse plotted tracks"
          >
            {browsable.slice(0, limit).map((p) => (
              <button
                key={p.id}
                className={
                  "explore-track-row " + (p.id === focus?.id ? "chosen" : "")
                }
                aria-pressed={p.id === focus?.id}
                data-track-id={p.id}
                onClick={e => {
                  if (e.shiftKey || e.metaKey || e.ctrlKey) pickPoints(e,[p]);
                  choose(p);
                }}
              >
                <SmallArt track={p.track} />
                <span className="explore-row-name">
                  <strong>{p.track.title}</strong>
                  <small>
                    {p.track.artist}
                    {p.track.bpm ? " · " + p.track.bpm + " BPM" : ""}
                  </small>
                </span>
                <KeyTag t={p.track} />
              </button>
            ))}
            {browsable.length > limit && (
              <Button
                className="show-track-list"
                onClick={() => setLimit((n) => n + 35)}
              >
                Show more tracks
              </Button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
