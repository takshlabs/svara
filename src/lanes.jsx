// The player lanes: a moving close-up waveform with the beat grid and cues, over the whole-track overview, with
// CDJ-style readouts beside them. One animation loop draws the lanes and writes the readouts through refs; React only
// renders when the track, the data or a setting changes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { api, Button, KeyTag, useApp } from "./common";
import { readWave } from "./waveform";
import { TILE, drawLane, drawOverview, laneData, renderTile } from "./deck-draw.mjs";
import {
  barBeatAt,
  barBeatLabel,
  barsLabel,
  beatDistance,
  beatGrid,
  beatsAt,
  countdownLabel,
  editableGrid,
  quantize,
  scaleTempo,
  segmentAt,
  setDownbeat,
  setTempo,
  shiftGrid,
  timeAtBeats,
} from "./beatgrid.mjs";
import { assignSlots, cueRgb, isHot, isLoop, nextCue, rgbCss, slotLetter } from "./cue-standards.mjs";
import { clock, useCueTools } from "./cue-tools";

export const SPANS = [2, 4, 8, 16, 32];
const DEFAULT_SPAN = 8;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Waveform for the lanes: the full-track colors at once, then the 150-columns-a-second detail when it arrives.
function useLaneData(t, readOnly, macTransport) {
  const [source, setSource] = useState({});
  useEffect(() => {
    setSource({});
    if (!t?.id || t.away) return;
    if (macTransport) {
      let request;
      let token;
      const refresh = () => {
        const frames = macTransport.dataset.id === t.id ? macTransport.frameSpace : null;
        if (frames?.token === token) return;
        token = frames?.token;
        request?.abort();
        setSource({ id: t.id, frames });
        if (!frames || readOnly) return;
        const controller = new AbortController();
        request = controller;
        api("native-wave", { token }, controller.signal).then((result) => {
          if (controller.signal.aborted || result?.sampleRate !== frames.sampleRate ||
              result.totalFrames !== frames.totalFrames ||
              !Number.isSafeInteger(result.framesPerColumn) || result.framesPerColumn < 1 || !result.data) return;
          const bytes = readWave(result.data);
          if (bytes.length !== 4 * Math.ceil(frames.totalFrames / result.framesPerColumn)) return;
          const pcm = { ...frames, framesPerColumn: result.framesPerColumn };
          setSource({ id: t.id, frames, detail: { rate: pcm.sampleRate / pcm.framesPerColumn, bytes, pcm } });
        }).catch(() => {});
      };
      for (const type of ["loadedmetadata", "emptied"]) macTransport.addEventListener(type, refresh);
      refresh();
      return () => {
        request?.abort();
        for (const type of ["loadedmetadata", "emptied"]) macTransport.removeEventListener(type, refresh);
      };
    }
    const request = new AbortController();
    let detailed = false;
    api("wave", { id: t.id, rgb: true }, request.signal)
      .then((w) => {
        if (!request.signal.aborted && !detailed) setSource({ id: t.id, rgb: w?.rgb ? readWave(w.rgb) : null, wave: w?.wave });
      })
      .catch(() => {});
    // Only tracks with audio on this computer have a detail measurement.
    if (!readOnly && (t.path || t.demo))
      api("wave-detail", { id: t.id }, request.signal)
        .then((d) => {
          if (request.signal.aborted || !d?.data) return;
          detailed = true;
          setSource({ id: t.id, detail: { rate: d.rate, bytes: readWave(d.data) } });
        })
        .catch(() => {});
    return () => request.abort();
  }, [t?.id, t?.path, t?.demo, t?.away, readOnly, macTransport]);
  // The 96-column summary that comes with the track is the last resort: too coarse for the moving lane.
  const overview = t?.rgbOverview;
  return useMemo(() => {
    if (macTransport) {
      const current = source.id === t?.id ? source : {};
      return { data: laneData(current, 0), frames: current.frames };
    }
    const legacy = source.id === t?.id && (source.detail || source.rgb?.length || source.wave?.length)
      ? source : { rgb: overview ? readWave(overview) : null };
    return { data: laneData(legacy, t?.duration) };
  }, [source, overview, t?.duration, t?.id, macTransport]);
}

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Draws both lanes and owns their pointer, wheel and keyboard input. `s` holds the latest props from React.
function createEngine(nodes, audio) {
  const { lane, overview, view, tip, out } = nodes;
  const s = { t: null, data: null, grid: null, cues: [], span: DEFAULT_SPAN, needle: 0.25, mode: "rgb" };
  const g = lane.getContext("2d");
  const og = overview.getContext("2d");
  const size = { w: 0, h: 0, ow: 0, oh: 0, dpr: window.devicePixelRatio || 1 };
  const tiles = new Map();
  const last = {};
  const clockState = { id: "", raw: -1, base: 0, at: 0, shown: 0 };
  let frame = 0,
    colors = null,
    colorsKey = "",
    tileKey = "",
    overviewKey = "",
    hits = [],
    hover = null,
    drag = null,
    overDrag = null,
    preview = null,
    wheel = 0,
    zoomWheel = 0,
    pps = 1,
    geometry = { origin: 0, pps: 1, now: 0 };

  const loaded = () => !!s.t && audio.current?.dataset.id === s.t.id;
  const playing = () => loaded() && !audio.current.paused;
  const duration = () => s.duration || 0;

  // The audio clock, smoothed: some engines report the position in steps, and the lane must never step back.
  function now() {
    if (!loaded()) return 0;
    if (drag) return drag.time;
    const a = audio.current;
    const raw = a.currentTime || 0,
      at = performance.now();
    if (a.native || a.paused || a.seeking || clockState.id !== s.t.id) {
      Object.assign(clockState, { id: s.t.id, raw, base: raw, at, shown: raw });
      return raw;
    }
    if (raw !== clockState.raw) Object.assign(clockState, { raw, base: raw, at });
    let value = Math.min(raw + 0.3, clockState.base + ((at - clockState.at) / 1000) * (a.playbackRate || 1));
    if (value < clockState.shown && clockState.shown - value < 0.08) value = clockState.shown;
    clockState.shown = value;
    return value;
  }

  function readColors() {
    const css = getComputedStyle(lane);
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const light = v("--deck-light", "0") === "1";
    colors = {
      light,
      downbeat: v("--deck-downbeat", light ? "#d93636" : "#ff5c5c"),
      beat: v("--deck-beat", light ? "#000" : "#fff"),
      label: v("--deck-label", light ? "#1c1f29" : "#e8ecf4"),
      halo: v("--deck-halo", light ? "#ffffff" : "#05070c"),
      needle: v("--deck-needle", light ? "#111318" : "#ffffff"),
      glow: v("--deck-glow", light ? "#111318" : "#ffffff"),
      played: v("--deck-played", light ? "rgba(255,255,255,.5)" : "rgba(5,7,12,.5)"),
      wash: v("--deck-wash", light ? "rgba(0,0,0,.035)" : "rgba(255,255,255,.03)"),
      ink: v("--deck-ink", light ? "#5b6274" : "#8fa0bf"),
      dataFont: v("--data-font", '"JetBrains Mono", monospace'),
      uiFont: css.fontFamily || "sans-serif",
    };
  }

  function tile(i) {
    let canvas = tiles.get(i);
    if (canvas) {
      tiles.delete(i);
      tiles.set(i, canvas);
      return canvas;
    }
    if ((i + 1) * TILE <= 0 || (i * TILE) / pps > duration()) return null;
    canvas = makeCanvas(TILE, size.h);
    renderTile(canvas, i, { data: s.data, pps, height: size.h, mode: s.mode, light: colors.light, ink: colors.ink });
    tiles.set(i, canvas);
    if (tiles.size > 48) tiles.delete(tiles.keys().next().value);
    return canvas;
  }

  function shownCues() {
    if (!preview) return s.cues;
    const list = s.cues.slice();
    const cue = list[preview.index];
    if (cue)
      list[preview.index] = {
        ...cue,
        time: preview.time,
        ...(isLoop(cue) ? { end: preview.time + cue.end - cue.time } : {}),
      };
    return list;
  }

  const setText = (node, key, value) => {
    if (node && last[key] !== value) {
      last[key] = value;
      node.textContent = value;
    }
  };
  const setProp = (node, key, name, value) => {
    if (node && last[key] !== value) {
      last[key] = value;
      if (value == null) node.removeAttribute(name);
      else if (name.startsWith("--")) node.style.setProperty(name, value);
      else node.setAttribute(name, value);
    }
  };

  function readouts(time, cues) {
    const t = s.t;
    const position = s.grid ? barBeatAt(s.grid, time) : null;
    setText(out.bar.current, "bar", position ? barBeatLabel(position) : "–");
    setText(out.elapsed.current, "elapsed", clock(time));
    setText(out.remaining.current, "remaining", "−" + clock(Math.max(0, duration() - time)));
    const next = nextCue(cues, time);
    const chip = out.chip.current;
    if (next) {
      setText(chip, "chip", isHot(next) ? slotLetter(next.num) : "");
      setProp(chip, "chipKind", "data-kind", isHot(next) ? "hot" : "memory");
      setProp(chip, "chipColor", "--cue", rgbCss(cueRgb(next, s.cueMode)));
      setText(
        out.count.current,
        "count",
        s.grid ? countdownLabel(beatDistance(s.grid, time, next.time), position?.meter ?? 4) : "−" + clock(next.time - time),
      );
    } else {
      setText(chip, "chip", "");
      setProp(chip, "chipKind", "data-kind", null);
      setText(out.count.current, "count", "–");
    }
    const bpm = segmentAt(s.grid, time)?.bpm ?? (t.bpm > 0 ? +t.bpm : null);
    setText(out.bpm.current, "bpm", bpm ? bpm.toFixed(2) : "—");
    setProp(out.phase.current, "beat", "data-beat", position ? String(position.beat) : null);
    if (!playing()) {
      setProp(lane, "valuenow", "aria-valuenow", String(Math.round(time)));
      setProp(
        lane,
        "valuetext",
        "aria-valuetext",
        (position ? "Bar " + barBeatLabel(position) + ", " : "") + clock(time) + " of " + clock(duration()),
      );
    }
  }

  function paintOverview() {
    if (!size.ow || !size.oh || !s.t) return;
    drawOverview(og, {
      width: size.ow,
      height: size.oh,
      dpr: size.dpr,
      data: s.data,
      duration: duration(),
      mode: s.mode,
      light: colors.light,
      ink: colors.ink,
      cues: shownCues(),
      cueMode: s.cueMode,
    });
  }

  function placeTip(clientX, top, text) {
    if (!tip.current) return;
    setText(tip.current, "tip", text);
    tip.current.style.left = clamp(clientX, 48, innerWidth - 48) + "px";
    tip.current.style.top = Math.max(0, top - 30) + "px";
    tip.current.hidden = false;
  }
  const hideTip = () => {
    if (tip.current) tip.current.hidden = true;
  };

  function laneTip() {
    if (hover == null) return;
    const time = (hover.x * size.dpr + geometry.origin) / geometry.pps;
    if (time < 0 || time > duration()) return hideTip();
    const position = barBeatLabel(barBeatAt(s.grid, time));
    placeTip(hover.clientX, hover.top, clock(time) + (position ? " · " + position : ""));
  }

  function draw() {
    frame = 0;
    const t = s.t;
    if (!t || !size.w || !size.h) return;
    const key = s.themeKey + "|" + size.dpr;
    if (key !== colorsKey) {
      readColors();
      colorsKey = key;
    }
    const time = now();
    const first = s.grid?.segments[0];
    const reference = t.bpm > 0 ? +t.bpm : first?.bpm || 120;
    const meter = first?.meter || 4;
    pps = size.w / ((s.span * meter * 60) / reference);
    const needle = Math.round(size.w * s.needle);
    const origin = time * pps - needle;
    const tiles_ = [s.dataId, pps.toFixed(6), size.h, s.mode, colors.light, colors.ink].join("|");
    if (tiles_ !== tileKey) {
      tiles.clear();
      tileKey = tiles_;
    }
    const cues = shownCues();
    hits = drawLane(g, {
      width: size.w,
      height: size.h,
      dpr: size.dpr,
      origin,
      pps,
      duration: duration(),
      colors,
      needle,
      grid: s.grid,
      bpm: segmentAt(s.grid, time)?.bpm ?? reference,
      meter,
      cues,
      cueMode: s.cueMode,
      hover: hover == null || drag ? null : Math.round(hover.x * size.dpr),
      dataFont: colors.dataFont,
      uiFont: colors.uiFont,
      tile: s.data ? tile : null,
    });
    geometry = { origin, pps, now: time };
    const overviewNow = [s.overviewStamp, size.ow, size.oh, colorsKey, preview ? preview.time : ""].join("|");
    if (overviewNow !== overviewKey) {
      overviewKey = overviewNow;
      paintOverview();
    }
    const length = duration();
    if (length > 0 || audio.current?.native) {
      const pct = (seconds) => (length > 0 ? clamp(seconds / length, 0, 1) * 100 : 0).toFixed(3) + "%";
      setProp(view, "play", "--play", pct(time));
      setProp(view, "viewStart", "--view-start", pct(origin / pps));
      setProp(view, "viewEnd", "--view-end", pct((origin + size.w) / pps));
    }
    readouts(time, cues);
    if (hover != null && !drag) laneTip();
    if (playing()) frame = requestAnimationFrame(draw);
  }

  function invalidate() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function hitAt(x, y) {
    const X = x * size.dpr,
      Y = y * size.dpr;
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i];
      if (X >= h.x && X <= h.x + h.w && Y >= h.y && Y <= h.y + h.h) return h;
    }
    return null;
  }

  function bounded(time) {
    const frames = s.frames;
    return frames
      ? clamp(Math.round(time * frames.sampleRate), 0, frames.totalFrames - 1) / frames.sampleRate
      : clamp(time, 0, Math.max(0, duration() - 0.001));
  }

  function setPosition(time) {
    if (drag || !loaded() || (audio.current.native && !s.frames)) return;
    s.tools.seekTo(s.t, bounded(time));
    invalidate();
  }

  // Move by beats, bars or 8-bar phrases on the grid (by seconds without one). Quantize lands on the grid.
  function nudge(steps, unit) {
    if (!loaded()) return;
    const time = audio.current.currentTime;
    if (!s.grid) return setPosition(time + steps * { beat: 0.5, bar: 2, phrase: 16 }[unit]);
    const meter = segmentAt(s.grid, time)?.meter || 4;
    const beats = { beat: 1, bar: meter, phrase: 8 * meter }[unit];
    let target = timeAtBeats(s.grid, beatsAt(s.grid, time) + steps * beats);
    if (s.quantize) target = quantize(s.grid, target, unit === "beat" ? "beat" : "bar");
    setPosition(target);
  }

  const point = (event, node) => {
    const box = node.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, box };
  };

  const listeners = [];
  const on = (node, type, handler, options) => {
    node.addEventListener(type, handler, options);
    listeners.push(() => node.removeEventListener(type, handler, options));
  };

  // The pointer owns the displayed clock until release. Seeking on every move
  // would restart the decoder and the native output queue on each event.
  on(lane, "pointerdown", (e) => {
    if (e.button !== 0 || e.ctrlKey || drag || overDrag != null || !loaded() || !duration()) return;
    const { x, y } = point(e, lane);
    const hit = hitAt(x, y);
    const a = audio.current;
    const resume = !a.paused;
    lane.setPointerCapture(e.pointerId);
    a.dataset.auto = "false";
    a.pause();
    const start = a.currentTime;
    drag = {
      id: e.pointerId, x0: e.clientX, perPixel: size.dpr / geometry.pps,
      moved: false, hit, cue: hit && s.cues[hit.index], start, time: start, resume,
    };
    hover = null;
    lane.style.cursor = "grabbing";
    hideTip();
    invalidate();
  });

  function moveGrab(clientX) {
    const dx = clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    if (drag.hit) {
      if (!s.editable || !drag.cue) return;
      const time = s.tools.snap(s.t, drag.cue.time + dx * drag.perPixel);
      preview = { index: drag.hit.index, time, base: s.t.cues };
    } else drag.time = bounded(drag.start - dx * drag.perPixel);
    invalidate();
  }

  on(lane, "pointermove", (e) => {
    if (drag) {
      if (drag.id === e.pointerId) moveGrab(e.clientX);
      return;
    }
    const { x, y, box } = point(e, lane);
    hover = e.pointerType === "touch" ? null : { x, clientX: e.clientX, top: box.top };
    const hit = hitAt(x, y);
    const cue = hit && s.cues[hit.index];
    lane.style.cursor = hit && !s.editable ? "pointer" : "grab";
    lane.title = cue ? cueTitleText(cue) : "";
    invalidate();
  });

  function finishGrab(commit, allowResume = true) {
    const done = drag;
    if (!done) return;
    drag = null;
    if (lane.hasPointerCapture(done.id)) lane.releasePointerCapture(done.id);
    lane.style.cursor = "";
    clockState.id = "";
    if (!commit) preview = null;
    if (loaded()) {
      if (commit && done.hit && done.cue) {
        if (done.moved && preview && s.editable) {
          const pending = preview;
          Promise.resolve(s.tools.moveCue(s.t, pending.index, pending.time))
            .catch(() => null)
            .then((result) => {
              if (result == null && preview === pending) preview = null;
              invalidate();
            });
        } else if (!done.moved) s.tools.jump(s.t, done.cue, false);
      } else if (commit && done.moved && !done.hit) setPosition(done.time);
      if (allowResume && done.resume && audio.current.paused) s.resume(s.t);
    }
    invalidate();
  }
  on(lane, "pointerup", (e) => {
    if (drag?.id !== e.pointerId) return;
    moveGrab(e.clientX);
    finishGrab(true);
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    on(lane, type, (e) => {
      if (drag?.id === e.pointerId) finishGrab(false);
    });
  }
  on(window, "blur", () => finishGrab(false, false));
  on(window, "keydown", e => {
    if (!drag) return;
    if (e.key === "Escape") finishGrab(false);
    if (["Escape", " ", "Home", "End", "PageUp", "PageDown", "ArrowLeft", "ArrowRight"].includes(e.key))
      e.preventDefault();
  }, true);
  on(audio.current, "play", () => {
    if (drag && loaded()) {
      audio.current.dataset.auto = "false";
      audio.current.pause();
    }
  });
  on(lane, "pointerleave", () => {
    hover = null;
    hideTip();
    invalidate();
  });
  on(lane, "dblclick", (e) => {
    if (!s.t) return;
    const { x, y } = point(e, lane);
    if (hitAt(x, y)) return s.tools.openCues();
    const time = (x * size.dpr + geometry.origin) / geometry.pps;
    if (time < 0 || time >= duration()) return;
    s.tools.addCue(s.t, time, e.shiftKey);
  });
  on(
    lane,
    "wheel",
    (e) => {
      if (!s.t) return;
      e.preventDefault();
      if (drag) return;
      const delta = (e.deltaMode === 1 ? 40 : 1) * (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
      if (e.ctrlKey || e.metaKey) {
        zoomWheel += delta;
        if (Math.abs(zoomWheel) < 50) return;
        const step = Math.sign(zoomWheel);
        zoomWheel = 0;
        const index = clamp(SPANS.indexOf(s.span) + step, 0, SPANS.length - 1);
        if (SPANS[index] !== s.span) s.setSpan(SPANS[index]);
        return;
      }
      wheel += delta;
      const steps = Math.trunc(wheel / 60);
      if (!steps) return;
      wheel -= steps * 60;
      nudge(steps, "beat");
    },
    { passive: false },
  );

  function seekOverview(e) {
    const { x, box } = point(e, overview);
    const time = clamp(x / box.width, 0, 1) * duration();
    if (s.frames) setPosition(time);
    else s.tools.seekTo(s.t, time);
  }
  on(overview, "pointerdown", (e) => {
    if (e.button !== 0 || drag || overDrag != null || !(duration() > 0)) return;
    overDrag = e.pointerId;
    overview.setPointerCapture(e.pointerId);
    seekOverview(e);
  });
  on(overview, "pointermove", (e) => {
    if (!(duration() > 0)) return;
    if (overDrag === e.pointerId) seekOverview(e);
    if (e.pointerType === "touch") return;
    const { x, box } = point(e, overview);
    const time = clamp(x / box.width, 0, 1) * duration();
    const from = geometry.now;
    const distance = s.grid
      ? barsLabel(beatDistance(s.grid, from, time), segmentAt(s.grid, from)?.meter ?? 4)
      : (time >= from ? "+" : "−") + clock(Math.abs(time - from));
    placeTip(e.clientX, lane.getBoundingClientRect().top, distance + " · " + clock(time));
  });
  const overEnd = (e) => {
    if (overDrag === e.pointerId) overDrag = null;
  };
  on(overview, "pointerup", overEnd);
  on(overview, "pointercancel", overEnd);
  on(overview, "lostpointercapture", overEnd);
  on(overview, "pointerleave", hideTip);

  for (const type of ["play", "playing", "pause", "seeked", "seeking", "timeupdate", "loadedmetadata", "emptied", "ratechange"])
    on(audio.current, type, invalidate);

  const resize = new ResizeObserver((entries) => {
    size.dpr = window.devicePixelRatio || 1;
    for (const entry of entries) {
      const box = entry.devicePixelContentBoxSize?.[0];
      const width = box ? box.inlineSize : Math.round(entry.contentRect.width * size.dpr);
      const height = box ? box.blockSize : Math.round(entry.contentRect.height * size.dpr);
      if (entry.target === lane) {
        if (hover) hideTip();
        hover = null;
        size.w = lane.width = width;
        size.h = lane.height = height;
      } else {
        size.ow = overview.width = width;
        size.oh = overview.height = height;
      }
    }
    // A resized canvas is blank: draw before the next paint.
    overviewKey = "";
    cancelAnimationFrame(frame);
    draw();
  });
  for (const node of [lane, overview]) {
    try {
      resize.observe(node, { box: "device-pixel-content-box" });
    } catch {
      resize.observe(node);
    }
  }
  const fonts = () => {
    colorsKey = "";
    overviewKey = "";
    invalidate();
  };
  document.fonts?.addEventListener?.("loadingdone", fonts);

  return {
    update(next) {
      const track = next.t?.id !== s.t?.id;
      // A new style reaches the root after this layout effect: read its colors on the next frame.
      const themed = next.themeKey !== s.themeKey;
      if (track) finishGrab(false, false);
      Object.assign(s, next);
      if (track) {
        preview = null;
        overDrag = null;
        wheel = zoomWheel = 0;
        hover = null;
        hideTip();
      }
      if (preview && s.t?.cues !== preview.base) preview = null;
      // Called from a layout effect: draw now, so new data or a new setting shows in the same paint.
      cancelAnimationFrame(frame);
      frame = 0;
      if (themed) invalidate();
      else draw();
    },
    key(e) {
      if (drag || e.altKey || e.ctrlKey || e.metaKey) return;
      const step = {
        ArrowLeft: [-1, e.shiftKey ? "bar" : "beat"],
        ArrowRight: [1, e.shiftKey ? "bar" : "beat"],
        PageUp: [1, "phrase"],
        PageDown: [-1, "phrase"],
      }[e.key];
      if (step) {
        e.preventDefault();
        nudge(...step);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        setPosition(e.key === "Home" ? 0 : duration());
      }
    },
    destroy() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.fonts?.removeEventListener?.("loadingdone", fonts);
      for (const off of listeners) off();
      hideTip();
    },
  };
}

function cueTitleText(cue) {
  const kind = isHot(cue) ? "Hot cue " + slotLetter(cue.num) : "Memory cue";
  return (cue.name ? kind + " · " + cue.name : kind) + " · " + clock(cue.time);
}

function GridEditor({ t, close, anchor }) {
  const { audio, changeGrid, readOnly } = useApp();
  const grid = beatGrid(t);
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector("button:enabled")?.focus({ preventScroll: true });
    const away = (e) => {
      if (!ref.current?.contains(e.target) && !anchor.current?.contains(e.target)) close();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);
  const at = () => (audio.current?.dataset.id === t.id ? audio.current.currentTime || 0 : 0);
  const apply = (segments, label) => changeGrid(t, segments, label);
  const editable = editableGrid(grid);
  const first = grid?.segments[0];
  const source = grid ? { Edited: "Edited in Srāva", Rekordbox: "From Rekordbox", Estimate: "Estimated" }[grid.source] : "";
  const locked = readOnly || !grid;
  return (
    <div
      ref={ref}
      className="deck-popover grid-editor"
      role="dialog"
      aria-label="Beat grid"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
          anchor.current?.focus({ preventScroll: true });
        }
      }}
    >
      <header>
        <strong>Beat grid</strong>
        <small>{source || "No grid"}</small>
        <Button icon={X} size={14} label="Close beat grid" onClick={close} />
      </header>
      {grid ? (
        <p className="grid-tempo">
          <b>{first.bpm.toFixed(2)}</b> BPM · {first.meterText ?? first.meter + "/4"}
          {!editable && <span> · {grid.segments.length} tempo markers</span>}
        </p>
      ) : (
        <p className="grid-tempo">This track has no steady tempo.</p>
      )}
      {!grid && t.bpm > 0 && !readOnly && (
        <button
          className="grid-wide"
          onClick={() =>
            apply(
              [{ time: Number.isFinite(t.phase) ? t.phase : 0, bpm: +t.bpm, meter: "4/4", beat: 1 }],
              `Made a beat grid at ${(+t.bpm).toFixed(2)} BPM`,
            )
          }
        >
          Make a grid at {(+t.bpm).toFixed(2)} BPM
        </button>
      )}
      <button
        className="grid-wide"
        disabled={locked || !editable}
        onClick={() => apply(setDownbeat(grid, at()), "Moved bar 1 to the playhead")}
      >
        Downbeat at playhead
      </button>
      <div className="grid-row" role="group" aria-label="Move the grid">
        <span>Move</span>
        {[-10, -1, 1, 10].map((ms) => (
          <button
            key={ms}
            disabled={locked}
            aria-label={`Move the grid ${ms > 0 ? "later" : "earlier"} by ${Math.abs(ms)} ms`}
            onClick={() => apply(shiftGrid(grid, ms), `Moved the grid ${ms > 0 ? "+" : "−"}${Math.abs(ms)} ms`)}
          >
            {ms > 0 ? "+" : "−"}
            {Math.abs(ms)}
          </button>
        ))}
        <small>ms</small>
      </div>
      <div className="grid-row" role="group" aria-label="Tempo">
        <span>Tempo</span>
        {[
          ["−0.01", "Slower by 0.01 BPM", () => setTempo(grid, first.bpm - 0.01, at())],
          ["+0.01", "Faster by 0.01 BPM", () => setTempo(grid, first.bpm + 0.01, at())],
          ["½×", "Half tempo", () => scaleTempo(grid, 0.5, at())],
          ["2×", "Double tempo", () => scaleTempo(grid, 2, at())],
        ].map(([text, label, make]) => (
          <button
            key={text}
            aria-label={label}
            title={label}
            disabled={locked || !editable}
            onClick={() => {
              const segments = make();
              apply(segments, `Set the tempo to ${segments[0].bpm.toFixed(2)} BPM`);
            }}
          >
            {text}
          </button>
        ))}
      </div>
      {t.beatGrid?.length > 0 && (
        <button className="grid-wide quiet" disabled={readOnly} onClick={() => apply(null, "Reset the beat grid")}>
          {t.rekordbox?.tempos?.length ? "Reset to the Rekordbox grid" : "Reset the grid"}
        </button>
      )}
      {grid && !editable && <p className="minor">Tempo changes stay as imported. You can move the whole grid.</p>}
    </div>
  );
}

// The scrub area (readouts and lanes) and the tempo readout, for the transport dock.
export function Deck({ t }) {
  const { audio, toggle, look, updateLook, readOnly, requestWaveform, theme, gridOpen, setGridOpen, macTransport } = useApp();
  const tools = useCueTools();
  const { data, frames } = useLaneData(t, readOnly, macTransport);
  const duration = macTransport ? (frames ? frames.totalFrames / frames.sampleRate : 0) : t.duration;
  const grid = useMemo(() => beatGrid(t), [t]);
  const cues = useMemo(() => assignSlots(t.cues ?? []), [t.cues]);
  const [span, setSpan] = useState(DEFAULT_SPAN);
  const needle = look.needle === 50 ? 0.5 : 0.25;
  const mode = look.waveform === "3band" ? "3band" : "rgb";
  const lane = useRef(null),
    overview = useRef(null),
    view = useRef(null),
    tip = useRef(null),
    bpmButton = useRef(null);
  const out = {
    bar: useRef(null),
    elapsed: useRef(null),
    chip: useRef(null),
    count: useRef(null),
    remaining: useRef(null),
    bpm: useRef(null),
    phase: useRef(null),
  };
  const engine = useRef(null);
  const dataStamp = useRef({ data: null, id: 0 });
  if (dataStamp.current.data !== data) dataStamp.current = { data, id: dataStamp.current.id + 1 };
  useLayoutEffect(() => {
    const instance = createEngine({ lane: lane.current, overview: overview.current, view: view.current, tip, out }, audio);
    engine.current = instance;
    return () => instance.destroy();
  }, [audio, macTransport]);
  const themeKey = [look.style, theme.mode, JSON.stringify(theme.tokens)].join("|");
  useLayoutEffect(() => {
    engine.current?.update({
      t,
      frames,
      duration,
      data,
      dataId: dataStamp.current.id,
      grid,
      cues,
      span,
      setSpan,
      needle,
      mode,
      cueMode: look.cueColors === "cdj" ? "cdj" : "colorful",
      quantize: look.quantize !== false,
      editable: tools.canEdit(t),
      tools,
      resume: toggle,
      themeKey,
      overviewStamp: [dataStamp.current.id, duration, mode, look.cueColors, themeKey].join("|") + "|" + cuesKey(cues),
    });
  });
  useEffect(() => {
    if (!macTransport) requestWaveform(t);
  }, [t.id, t.path, t.rgbOverview, requestWaveform, macTransport]);
  useEffect(() => setGridOpen(false), [t.id]);
  const meter = clamp(grid?.segments[0]?.meter ?? 4, 1, 8);
  const tempo = grid?.segments[0]?.bpm ?? (t.bpm > 0 ? +t.bpm : 0);
  const kind = data?.bands ? mode : data ? "amplitude" : "none";
  return (
    <>
      <div className="scrub deck" data-grid={grid ? grid.source.toLowerCase() : "none"}>
        <div className="deck-read">
          <b ref={out.bar} className="deck-bar" title="Bar and beat at the needle">
            –
          </b>
          <span ref={out.elapsed}>0:00.0</span>
        </div>
        <div className="deck-lanes">
          <canvas
            ref={lane}
            className="deck-lane"
            data-waveform={kind}
            data-waveform-source={data?.kind}
            tabIndex={0}
            role="slider"
            aria-label="Track position"
            aria-description="Hold to pause. Drag to change the position. Release to continue. Press Escape to cancel."
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={0}
            aria-keyshortcuts="ArrowLeft ArrowRight PageUp PageDown Home End"
            onKeyDown={(e) => engine.current?.key(e)}
          />
          <div className="deck-chips">
            <button
              type="button"
              title="Zoom with Ctrl or ⌘ and the mouse wheel. Select to reset."
              aria-label={`Zoom: ${span} bars`}
              onClick={() => setSpan(span === DEFAULT_SPAN ? 16 : DEFAULT_SPAN)}
            >
              {span} bars
            </button>
            <button
              type="button"
              title="Needle position"
              aria-label={`Needle at ${needle === 0.5 ? "the center" : "25%"}`}
              onClick={() => updateLook({ ...look, needle: needle === 0.5 ? 25 : 50 })}
            >
              {needle === 0.5 ? "50/50" : "25/75"}
            </button>
          </div>
          <div className="deck-overview" ref={view}>
            <canvas ref={overview} data-waveform={kind} data-waveform-source={data?.kind} aria-hidden="true" />
            <i className="deck-played" />
            <i className="deck-view" />
            <i className="deck-head" />
          </div>
        </div>
        <div className="deck-read end">
          <b className="deck-next" title="Beats to the next cue">
            <i ref={out.chip} className="deck-chip" />
            <span ref={out.count}>–</span>
          </b>
          <span ref={out.remaining}>−0:00.0</span>
        </div>
      </div>
      <div className="now-metrics">
        <button
          ref={bpmButton}
          type="button"
          className="deck-bpm"
          aria-expanded={!!gridOpen}
          aria-haspopup="dialog"
          title="Beat grid (G)"
          onClick={() => setGridOpen(!gridOpen)}
        >
          <b ref={out.bpm}>{tempo ? tempo.toFixed(2) : "—"}</b>
          <small>BPM</small>
          <span className="deck-phase" ref={out.phase} aria-hidden="true">
            {Array.from({ length: meter }, (_, i) => (
              <i key={i} />
            ))}
          </span>
        </button>
        <KeyTag t={t} />
        {gridOpen && <GridEditor t={t} anchor={bpmButton} close={() => setGridOpen(false)} />}
      </div>
      {createPortal(<span ref={tip} className="wave-time deck-tip" hidden aria-hidden="true" />, document.body)}
    </>
  );
}

const cuesKey = (cues) => cues.map((c) => [c.time, c.end, c.num, c.type, c.color].join(",")).join(";");
