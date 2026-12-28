import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Maximize2,
} from "lucide-react";
import { Pause, Play, Plus } from "./brand/icons";
import { Art } from "./art";
import { Button, KeyTag, time, useApp } from "./common";

export function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((old) =>
        old.width === width && old.height === height ? old : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

export function canvasContext(canvas, width, height) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const c = canvas.getContext("2d");
  c.scale(dpr, dpr);
  return c;
}

export function FieldSelect({ label, value, options, onChange }) {
  return (
    <label className="explore-select">
      <span>{label}</span>
      <div>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
        <ChevronDown size={12} />
      </div>
    </label>
  );
}

export function SmallArt({ track }) {
  return <Art t={track} />;
}

export function PlayTrack({ track, children, label, ...props }) {
  const { selected, playing, toggle } = useApp();
  const active = playing && selected?.id === track.id;
  return (
    <Button
      icon={active ? Pause : Play}
      onClick={() => toggle(track)}
      {...props}
      label={active ? "Pause " + track.title : label}
    >
      {active && children ? "Pause" : children}
    </Button>
  );
}

export function TrackFacts({ track }) {
  return (
    <div className="explore-facts">
      <span>
        <small>BPM</small>
        <strong>{track.bpm || "—"}</strong>
      </span>
      <span>
        <small>Key</small>
        <KeyTag t={track} />
      </span>
      <span>
        <small>Energy</small>
        <strong>{track.energy || "—"}</strong>
      </span>
      <span>
        <small>Time</small>
        <strong>{time(track.duration)}</strong>
      </span>
    </div>
  );
}

export function SelectedTrack({
  track,
  label = "Selected track",
  children,
  connect,
}) {
  const { select, setPanel, setModal } = useApp();
  return (
    <section className="explore-track" aria-label={label}>
      <div className="explore-label">
        <span>{label}</span>
        <Button
          label="Open track details"
          icon={Maximize2}
          size={13}
          onClick={() => {
            select(track);
            setPanel(true);
          }}
        />
      </div>
      <div className="explore-track-identity">
        <SmallArt track={track} />
        <div>
          <h2 title={track.title}>{track.title}</h2>
          <p title={track.artist}>{track.artist}</p>
        </div>
      </div>
      <TrackFacts track={track} />
      {children}
      <div className="explore-track-buttons">
        <PlayTrack
          track={track}
          className="primary"
          label={"Audition " + track.title}
        >
          Audition
        </PlayTrack>
        <Button
          icon={Plus}
          label={"Add " + track.title + " to a set"}
          onClick={() => setModal({ type: "add", ids: [track.id] })}
        >
          Add to
        </Button>
        {connect && (
          <Button
            icon={ArrowUpRight}
            size={15}
            label="Find transitions for this track"
            onClick={connect}
          />
        )}
      </div>
    </section>
  );
}
