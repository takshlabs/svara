import { useLayoutEffect, useRef, useState, useMemo } from "react";
import { beatGrid, quantize } from "./beatgrid.mjs";
import { drawLane, renderTile, TILE } from "./deck-draw.mjs";
import { supported } from "./grid.mjs";
import { deckTime, moveCue, previewClock } from "./preview-controls.mjs";
import { clamp } from "./music.mjs";
import { assignSlots } from "./cue-standards.mjs";

const colors = {
  downbeat: "#ff635b",
  beat: "#fff",
  label: "#f1f4ff",
  halo: "#070910",
  needle: "#fff",
  glow: "#fff",
  played: "#05071069",
  wash: "#ffffff09",
};

export function PreviewLane({ track, deck, plan, position, mode, span, align, snap, scrub, commit, loop }) {
  const canvas = useRef(null);
  const drag = useRef(null);
  const [offset, setOffset] = useState(0);
  const [size, resize] = useState({});
  const grid = beatGrid(track);
  const speed = deck ? plan.speed : 1;
  const start = deck ? plan.downbeat : plan.out;
  const now = deckTime(plan, deck, position) + offset;
  const seconds = span * plan.beat;
  const cues = useMemo(() => assignSlots(track.cues.filter((c) => !c.suggested)), [track]);
  useLayoutEffect(() => {
    const el = canvas.current;
    const observer = new ResizeObserver(() => {
      const dpr = Math.min(3, devicePixelRatio || 1);
      el.width = Math.round(el.clientWidth * dpr);
      el.height = Math.round(el.clientHeight * dpr);
      resize({ width: el.width, height: el.height, dpr });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const tiles = useMemo(() => new Map(), [size, mode, seconds, speed, track]);
  useLayoutEffect(() => {
    const { width, height, dpr } = size;
    if (!width || !height) return;
    const g = canvas.current.getContext("2d");
    const needle = Math.round(width * 0.36);
    const pps = width / (speed * seconds);
    const origin = now * pps - needle;
    const tile = (index) => {
      if (!tiles.has(index)) {
        const strip = document.createElement("canvas");
        strip.width = TILE;
        strip.height = height;
        renderTile(strip, index, { data: track.lane, pps, height, mode, light: false, ink: "#a4bcff" });
        if (tiles.size >= 32) tiles.delete(tiles.keys().next().value);
        tiles.set(index, strip);
      }
      return tiles.get(index);
    };

    drawLane(g, {
      ...size,
      pps,
      origin,
      duration: track.duration,
      needle,
      tile,
      colors,
      grid,
      showBeat: (time) => supported(track, time),
      bpm: track.bpm,
      cues,
      uiFont: "sans-serif",
      dataFont: "monospace",
    });
    const x = (time) => ((time - position) * width) / seconds + needle;
    // Dim the deck outside the audible part of the mix. Keep both sources
    // visible under the playhead when moving the entrance against the exit.
    g.fillStyle = "#06091299";
    if (deck) g.fillRect(0, 0, x(plan.lead), height);
    else g.fillRect(x(plan.lead + plan.duration), 0, width, height);
    if (loop) {
      g.fillStyle = "#ffcb4833";
      g.fillRect(x(loop.start), 0, x(loop.end) - x(loop.start), height);
    }
    // Keep the playhead bright even when one deck is silent.
    g.fillStyle = "#fff";
    g.fillRect(needle - dpr, 0, 2 * dpr, height);
    function flag(time, text, color) {
      const left = x(time);
      g.fillStyle = color;
      g.fillRect(left, 0, 1.5 * dpr, height);
      g.font = "bold " + Math.round(10 * dpr) + "px sans-serif";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillRect(left, 0, g.measureText(text).width + 10 * dpr, 16 * dpr);
      g.fillStyle = "#0b101a";
      g.fillText(text, left + 5 * dpr, 8 * dpr);
    }
    flag(plan.lead, deck ? "IN" : "OUT", deck ? "#ffb574" : "#80dfff");
    if (!deck) flag(plan.lead + plan.duration, "END", "#80dfff");
    if (deck && plan.dropAt !== null && plan.dropAt >= 0) flag(plan.lead + plan.dropAt, "TARGET", "#ffb574");
  }, [size, now, seconds, speed, mode, grid, cues, tiles, track, deck, plan, position, loop]);

  function point(e, finish = false) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const delta = ((d.x - e.clientX) * seconds) / d.width;
    d.moved ||= Math.abs(d.x - e.clientX) > 2;
    const free = !snap || e.altKey;
    if (d.align) {
      const raw = clamp(start + delta * speed, 0, track.duration - 0.25);
      const value = !free && grid && supported(track, raw) ? quantize(grid, raw) : raw;
      d.value = clamp(value, 0, track.duration - 0.25);
      setOffset(finish ? 0 : d.value - start);
      if (finish && d.moved) commit(d.value);
    } else {
      const value = d.pos + (d.moved ? delta : finish ? (d.fraction - 0.36) * seconds : 0);
      scrub(value, free, finish ? "end" : "move");
    }
  }
  return (
    <div className="preview-lane">
      <canvas
        ref={canvas}
        aria-label={"Deck " + (deck ? "B" : "A") + " waveform"}
        title="Drag to scrub. Shift-drag to move one cue. Hold Alt for free movement."
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return;
          const box = e.currentTarget.getBoundingClientRect();
          e.currentTarget.setPointerCapture(e.pointerId);
          const slip = align || e.shiftKey;
          drag.current = {
            id: e.pointerId,
            x: e.clientX,
            pos: position,
            width: box.width,
            fraction: (e.clientX - box.left) / box.width,
            align: slip,
          };
          if (!slip) scrub(position, true, "begin");
        }}
        onPointerMove={(e) => point(e)}
        onPointerUp={(e) => {
          point(e, true);
          drag.current = null;
        }}
        onLostPointerCapture={() => {
          if (drag.current && !drag.current.align) scrub(drag.current.pos, true, "end");
          drag.current = null;
          setOffset(0);
        }}
      />
      <span>{deck ? "B" : "A"}</span>
      {offset !== 0 && <output>{previewClock(start + offset)}</output>}
    </div>
  );
}

export function JumpBank({ track, start, id, commit, reset, manual }) {
  return (
    <div className="jump-bank" data-deck={id}>
      <div>
        <strong>{id} · Beat jump</strong>
        <time>{previewClock(start)}</time>
        <button type="button" aria-label={"Reset deck " + id + " cue"} onClick={reset} disabled={!manual}>
          Auto
        </button>
      </div>
      <div className="jump-pads">
        {[-1, -4, -8, -16, 1, 4, 8, 16].map((n) => {
          const next = moveCue(track, start, n);
          const label =
            "Deck " +
            id +
            " " +
            (n < 0 ? "back " : "forward ") +
            Math.abs(n) +
            (Math.abs(n) === 1 ? " beat" : " beats");
          return (
            <button
              key={n}
              title={next !== null && !supported(track, next) ? label + " · Sync off at this cue" : label}
              aria-label={label}
              disabled={next === null}
              onClick={() => commit(next)}
            >
              {n < 0 ? "−" : "+"}
              {Math.abs(n)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
