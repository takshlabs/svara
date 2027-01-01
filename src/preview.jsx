import { useState, useEffect, useMemo, useRef } from "react";
import { BookmarkCheck, ChevronDown, LoaderCircle, Minus, Plus, RotateCcw, Square } from "lucide-react";
import { Play } from "./brand/icons";
import { Button, Modal, Track, useApp } from "./common";
import { clamp, harmony } from "./music.mjs";
import { transitionPlan, dropTarget } from "./grid.mjs";
import { WaveBars, lightWaveform } from "./waveform";
import { assignSlots, cueLabel } from "./cue-standards.mjs";

const presets = [4, 8, 16, 32];
const clockText = (value) => {
  const tenths = Math.max(0, Math.round(value * 10));
  return Math.floor(tenths / 600) + ":" + ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
};
const timeText = (value) => value.toFixed(Number.isInteger(value) ? 0 : 1) + " s";
const signed = (value) => (value > 0 ? "+" : "") + value;

function Marker({ name, kind, at, value, min, max, step, valueText, timeline, commit, begin }) {
  const gesture = useRef(null);
  const [drag, setDrag] = useState(null);
  const bounded = (n) => clamp(Math.round(n * 1000) / 1000, min, max);
  const next = (event) => {
    const current = gesture.current;
    const dx = event.clientX - current.x;
    return { at: clamp(current.at + dx / current.width, 0, 1),
      value: bounded(current.value + Math.round(dx / current.width * timeline / step) * step) };
  };
  function finish(event, apply) {
    if (gesture.current?.id !== event.pointerId) return;
    const changed = Math.abs(event.clientX - gesture.current.x) > 2;
    const selected = apply && changed ? next(event).value : null;
    gesture.current = null;
    setDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (selected !== null) commit(selected);
  }
  return (
    <button type="button" className={"transition-marker " + kind} role="slider"
      aria-label={name} aria-valuemin={min} aria-valuemax={max} aria-valuenow={drag?.value ?? value}
      aria-valuetext={valueText(drag?.value ?? value)} title={name}
      style={{ "--marker": (drag?.at ?? at) * 100 + "%" }}
      onPointerDown={(event) => {
        if (event.button !== 0 || gesture.current) return;
        const width = event.currentTarget.parentElement.getBoundingClientRect().width;
        if (!width) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { id: event.pointerId, x: event.clientX, width, at, value };
        begin();
      }}
      onPointerMove={(event) => { if (gesture.current?.id === event.pointerId) setDrag(next(event)); }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={(event) => finish(event, false)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && gesture.current) {
          event.preventDefault();
          finish({ pointerId: gesture.current.id, currentTarget: event.currentTarget }, false);
          return;
        }
        const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
        if (!direction && !["Home", "End"].includes(event.key)) return;
        event.preventDefault();
        commit(bounded(event.key === "Home" ? min : event.key === "End" ? max :
          value + direction * step * (event.shiftKey ? 4 : 1)));
      }}>
      {drag ? <span className="transition-marker-value">{valueText(drag.value)}</span> : null}
      <span aria-hidden="true">{kind === "out" ? "A" : kind === "in" ? "B" : kind === "end" ? "↔" : "◆"}</span>
    </button>
  );
}

function Tape({ levels, plan, position, seek, markers, begin, error }) {
  const { look } = useApp();
  const { lead, duration, total, dropAt, skip } = plan;
  const fraction = (value) => clamp(value / Math.max(total, 0.001), 0, 1);
  const at = (value) => fraction(value) * 100 + "%";
  const target = dropAt !== null && dropAt >= 0 && lead + dropAt < total;
  return (
    <div className="transition-tape" role="region" aria-label="Transition timeline">
      <div className="transition-zones">
        <span><i className="track-a" />A solo <b>{timeText(lead)}</b></span>
        <span><i className="track-ab" />Crossfade <b>{timeText(duration)}</b></span>
        <span><i className="track-b" />B solo <b>{timeText(plan.tail)}</b></span>
      </div>
      <div className="transition-lanes">
        <div className="transition-lanes-inner">
          <div className="transition-fade" style={{ left: at(lead), width: at(duration) }}>
            <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
              <path className="track-a" vectorEffect="non-scaling-stroke" d="M0 3 C40 3 71 14 100 37"/>
              <path className="track-b" vectorEffect="non-scaling-stroke" d="M0 37 C29 14 60 3 100 3"/>
            </svg>
            {levels?.bassSwap != null && <span className="transition-bass-line" style={{ left: levels.bassSwap * 100 + "%" }} />}
          </div>
          {[0, 1].map((index) => (
            <svg key={index} className={index ? "track-b" : "track-a"} viewBox="0 0 960 60"
              preserveAspectRatio="none" aria-hidden="true">
              <WaveBars levels={levels?.peaks[index]} colors={look.waveform === "classic" ? null : levels?.colors?.[index]}
                width={960} height={60} light={lightWaveform(look.style)} mode={look.waveform} />
            </svg>
          ))}
          <div className="transition-playhead" aria-hidden="true" style={{ left: at(position) }} />
          {skip && <span className="transition-cut" style={{ left: at(lead + skip.at) }} aria-hidden="true" />}
          <input className="transition-seek" type="range" aria-label="Seek transition"
            min="0" max={Math.max(0.01, total)} step=".01" value={clamp(position, 0, total)}
            disabled={duration < 0.25} onChange={(event) => seek(+event.target.value)} />
          <Marker {...markers.out} kind="out" at={fraction(lead)} timeline={total} begin={begin} />
          <Marker {...markers.in} kind="in" at={fraction(lead)} timeline={total} begin={begin} />
          <Marker {...markers.end} kind="end" at={fraction(lead + duration)} timeline={markers.end.timeline} begin={begin} />
          <Marker {...markers.target} kind="target" at={fraction(target ? lead + dropAt : lead + duration)}
            timeline={total * plan.speed} begin={begin} />
        </div>
        {!error && !levels && duration >= 0.25 && <span className="transition-render" role="status">Preparing audio…</span>}
      </div>
      <div className="transition-tape-meta">
        <span className="transition-clock">{clockText(position)} <span>/ {clockText(total)}</span></span>
        <small>{skip ? "B skips " + timeText(skip.omitted * plan.speed) + " at " + clockText(lead + skip.at)
          : plan.drop ? target ? plan.drop.label + " at " + clockText(lead + dropAt) : "Target is outside this preview" : "B plays from its mix-in point"}</small>
        {levels?.bassSwap != null && <small>Bass swap at {clockText(lead + duration * levels.bassSwap)}</small>}
      </div>
    </div>
  );
}

function Stepper({ name, value, down, up, reset, children }) {
  return (
    <div className="transition-module" role="group" aria-label={name}>
      <span className="transition-label">{name}</span>
      <div className="transition-stepper">
        <Button icon={Minus} label={"Decrease " + name.toLowerCase()} onClick={down} disabled={!down} />
        <output>{value}</output>
        <Button icon={Plus} label={"Increase " + name.toLowerCase()} onClick={up} disabled={!up} />
        {reset && <Button icon={RotateCcw} label={"Reset " + name.toLowerCase()} onClick={reset} />}
      </div>
      {children}
    </div>
  );
}

function CueMenu({ name, track, set, target, value }) {
  const cues = assignSlots(track.cues);
  const points = [
    ...(target ? [{ label: "Automatic", time: undefined }, { label: "No target", time: null }] :
      [{ label: "Automatic", time: undefined }, { label: "Track start", time: 0 }]),
    ...cues,
    ...(target ? [] : (track.suggested ?? []).filter(cue => !cues.some(saved => Math.abs(cue.time - saved.time) < 0.1))),
  ];
  return (
    <details className="transition-cues">
      <summary aria-label={name + " presets"}>{target ? "Targets" : "Cues"} <ChevronDown size={13} /></summary>
      <div className="transition-cue-list">
        {points.map((cue, index) => (
          <button type="button" key={index} onClick={(event) => {
            const menu = event.currentTarget.closest("details");
            menu.open = false;
            menu.querySelector("summary").focus();
            set(cue.time);
          }}>
            {cue.label || cueLabel(cue)} {typeof cue.time === "number" && <span>{clockText(cue.time)}</span>}
          </button>
        ))}
        <form onSubmit={(event) => {
          event.preventDefault();
          const seconds = event.currentTarget.elements.seconds.valueAsNumber;
          if (!Number.isFinite(seconds)) return;
          const menu = event.currentTarget.closest("details");
          menu.open = false;
          menu.querySelector("summary").focus();
          set(seconds);
        }}>
          <label>Exact time in seconds
            <input type="number" name="seconds" min="0" max={Math.floor((track.duration - 0.001) * 1000) / 1000}
              step=".001" required key={value} defaultValue={value == null ? undefined : +value.toFixed(3)} />
          </label>
          <button type="submit">Set time</button>
        </form>
      </div>
    </details>
  );
}

function LengthControl({ name, value, seconds, max, change }) {
  const step = seconds ? 0.5 : 1;
  return (
    <Stepper name={name} value={seconds ? timeText(value) : value + " bars"}
      down={value > step ? () => change(Math.max(step, value - step)) : null}
      up={value < max ? () => change(Math.min(max, value + step)) : null}>
      <div className="transition-presets" role="group" aria-label={name + " presets"}>
        {presets.map((n) => <button type="button" key={n} onClick={() => change(n)}
          aria-pressed={value === n} aria-label={n + (seconds ? " seconds" : " bars")}>{n}</button>)}
      </div>
    </Stepper>
  );
}
function peaks(encoded) {
  const data = atob(encoded || "");
  return [0, 320].map(start => btoa(
    Array.from(data.slice(start, start + 320),
      char => String.fromCharCode(Math.round(100 * Math.sqrt(char.charCodeAt(0) / 255))))
      .join("")
  ));
}
export function Preview({ a, b, audition }) {
  const { audio, library, saveMix, saveMixDraft, select, setPanel, setTab, setModal } = useApp();
  const saved = library.mixes?.[JSON.stringify([a.id, b.id])];
  const defaults = {
    bars: 8,
    tail: dropTarget(b) ? 8 : 16,
    sync: true,
    bass: true,
    nudge: 0,
  };
  const [options, setOptions] = useState(library.mixDrafts?.[JSON.stringify([a.id, b.id])] || saved || defaults);
  const optionsRef = useRef(options);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const same = !!saved && JSON.stringify(saved) === JSON.stringify(options);
  async function save() {
    setSaving(true);
    try {
      setSaveError("");
      await saveMix({ from: a.id, to: b.id, options });
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  }
  async function resetSaved() {
    setSaving(true);
    try {
      setSaveError("");
      await saveMix({ from: a.id, to: b.id, options: null });
      stop();
      request.current?.abort();
      optionsRef.current = defaults;
      setOptions(defaults);
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  }
  const plan = useMemo(() => transitionPlan(a, b, options), [a, b, options]);
  const {
    out,
    incoming,
    duration,
    canSync,
    reason,
    speed,
    ga,
    gb,
    total,
  } = plan;
  const [state, setState] = useState(""),
    [position, setPosition] = useState(0),
    [levels, setLevels] = useState(null),
    [error, setError] = useState("");
  const ctx = useRef(),
    source = useRef(),
    envelope = useRef(),
    buffer = useRef(),
    request = useRef(),
    timer = useRef(),
    clock = useRef(0),
    intent = useRef(null);
  const unavailable = a.offline || b.offline || a.away || b.away;
  const isPlaying = state === "playing";
  const loading = state === "loading";
  function clear() {
    cancelAnimationFrame(timer.current);
    intent.current = null;
    const node = source.current;
    if (node) {
      const gain = envelope.current.gain;
      const now = ctx.current.currentTime;
      // A short release avoids a click when seeking or pausing at a loud sample.
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(0, now + 0.009);
      const volume = envelope.current;
      node.onended = () => { node.disconnect(); volume.disconnect(); };
      node.stop(now + 0.01);
      source.current = null;
    }
  }
  function stop(value = 0) {
    clear();
    setPosition(value);
    setState("");
  }
  function play(offset) {
    const context = ctx.current;
    if (!context || !buffer.current) return;
    clear();
    const node = context.createBufferSource(),
      volume = context.createGain();
    node.buffer = buffer.current;
    const start = context.currentTime + 0.02;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(audio.current.volume, start + 0.008);
    node.connect(volume).connect(context.destination);
    source.current = node;
    envelope.current = volume;
    const from = offset >= total - 0.01 ? 0 : offset;
    clock.current = start - from;
    node.onended = () => {
      if (source.current === node) {
        node.disconnect();
        volume.disconnect();
        source.current = null;
        stop(total);
      }
    };
    node.start(start, from);
    setState("playing");
    const update = () => {
      setPosition(clamp(context.currentTime - clock.current, 0, total));
      timer.current = requestAnimationFrame(update);
    };
    update();
  }
  function prepare(params) {
    request.current?.abort();
    const control = new AbortController();
    request.current = control;
    setError("");
    setLevels(null);
    buffer.current = null;
    if (unavailable) {
      setError("Audio is offline. Reconnect both source files to preview.");
      return;
    }
    if (transitionPlan(a, b, params).duration < 0.25) {
      setError("Select an earlier cue.");
      return;
    }
    fetch("/transition", {
      method: "POST",
      headers: { "X-Taal": "1" },
      body: JSON.stringify({ from: a.id, to: b.id, options: params }),
      signal: control.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw Error((await res.json().catch(() => null))?.error || "Cannot render the preview. Try again.");
        const pcm = new Float32Array(await res.arrayBuffer());
        if (control.signal.aborted) return;
        const rendered = new AudioBuffer({
          length: pcm.length / 2,
          numberOfChannels: 2,
          sampleRate: Number(res.headers.get("X-Sample-Rate")),
        });
        for (let k = 0; k < 2; k++) {
          const channel = rendered.getChannelData(k);
          for (let i = 0; i < channel.length; i++) channel[i] = pcm[2 * i + k];
        }
        buffer.current = rendered;
        const bassSwap = res.headers.get("X-Bass-Swap");
        setLevels({ peaks: peaks(res.headers.get("X-Levels")), colors: res.headers.get("X-Wave-Colors")?.split(","), bassSwap: bassSwap === null ? null : +bassSwap });
        if (intent.current !== null) play(intent.current);
      })
      .catch((e) => {
        if (!control.signal.aborted) {
          stop();
          setError(e.message);
        }
      });
  }
  useEffect(() => {
    audio.current.pause();
    if (audition) start();
    return () => {
      clear();
      request.current?.abort();
      ctx.current?.close();
    };
  }, []);
  useEffect(() => {
    const pending = setTimeout(() => prepare(options), 140);
    return () => clearTimeout(pending);
  }, [options]);
  function change(patch) {
    if (saving) return;
    setSaveError("");
    const next = { ...optionsRef.current, ...patch };
    stop();
    request.current?.abort();
    buffer.current = null;
    setLevels(null);
    setError("");
    optionsRef.current = next;
    setOptions(next);
    saveMixDraft({ from: a.id, to: b.id, options: next }).catch((error) => setSaveError(error.message));
  }
  function start() {
    try {
      ctx.current ??= new AudioContext();
      ctx.current.resume().catch(() => {
        stop();
        setError("Enable audio playback and try again.");
      });
      if (buffer.current) play(position);
      else {
        intent.current = position;
        setState("loading");
        if (error) prepare(options);
      }
    } catch (e) {
      setError(e.message);
    }
  }
  function seek(value) {
    if (value >= total - 0.01) {
      stop(total);
      return;
    }
    if (isPlaying) play(value);
    else {
      if (loading) intent.current = value;
      setPosition(value);
    }
  }
  const seconds = !ga || !gb || options.fadeSeconds !== undefined || options.tailSeconds !== undefined;
  const fadeLength = seconds ? plan.desired : options.bars;
  const playOn = seconds ? Math.min(120, plan.after) : options.tail;
  const setFade = (value) => change(seconds ? { fadeSeconds: value } : { bars: value });
  const setTail = (value) => change(seconds ? { tailSeconds: value } : { tail: value });
  const cue = (key, track, value, set, step = 0.1) => ({
    name: key, min: 0, max: Math.max(0, Math.floor((track.duration - 0.25) * 1000) / 1000),
    step, value, valueText: clockText, commit: set,
  });
  const setOut = (value) => change({ startA: value });
  const setIn = (value) => change({ startB: value });
  const setTarget = (value) => change({ target: value, startB: undefined });
  const markers = {
    out: cue("Mix out", a, out, setOut, canSync && options.sync ? plan.barA : 0.1),
    in: cue("Mix in", b, plan.downbeat, setIn,
      canSync && options.sync ? (parseInt(gb.meter) || 4) * 60 / gb.bpm : 0.1),
    target: cue("Track B target", b, plan.drop?.time ?? Math.max(0, Math.min(b.duration - 0.25, incoming + duration * speed)), setTarget),
    end: {
      name: "Fade length", min: seconds ? 0.5 : 1, max: seconds ? 80 : 32,
      value: fadeLength, step: seconds ? 0.5 : 1,
      timeline: seconds ? total : total / plan.barA,
      valueText: seconds ? timeText : (value) => value + " bars", commit: setFade,
    },
  };
  const cueControl = (marker, track, preset, target = false) => (
    <Stepper name={marker.name} value={target && !plan.drop ? "None" : clockText(marker.value)}
      down={marker.value > marker.min ? () => marker.commit(Math.max(marker.min, marker.value - marker.step)) : null}
      up={marker.value < marker.max ? () => marker.commit(Math.min(marker.max, marker.value + marker.step)) : null}>
      <CueMenu name={marker.name} track={track} set={preset} target={target} value={target ? plan.drop?.time : marker.value} />
    </Stepper>
  );
  const delta = (b.bpm || gb?.bpm) && (a.bpm || ga?.bpm)
    ? Math.round(((gb?.bpm || b.bpm) - (ga?.bpm || a.bpm)) * 10) / 10 : null;
  const keyRelation = a.key && b.key && parseInt(a.key) === parseInt(b.key) && a.key !== b.key
    ? (b.key.endsWith("B") ? "Relative major" : "Relative minor") : harmony(a.key, b.key)[1];
  const togglePlay = () => isPlaying ? stop(position) : loading ? stop(position) : start();
  const offset = options.nudge ?? 0;
  return (
    <Modal wide focusDialog className="transition-dialog" title="Transition preview" onKeyDown={(event) => {
      if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
        event.target.closest("input,textarea,select,button,summary,[role=slider],[contenteditable]")) return;
      event.preventDefault();
      if (!unavailable && duration >= 0.25) togglePlay();
    }}>
      <div className="transition-decks">
        {[[a, "A", ga], [b, "B", gb]].map(([track, deck, grid]) => (
          <div className={"transition-deck track-" + deck.toLowerCase()} key={deck}>
            <span className="transition-deck-id" aria-label={"Deck " + deck}>{deck}</span>
            <Track t={track} />
            <div className="transition-deck-facts">
              <b>{grid?.bpm || track.bpm ? (grid?.bpm || track.bpm) + " BPM" : "BPM unknown"}</b>
              <small>{track.key || "Key unknown"} · {grid?.source || "Grid unavailable"}</small>
            </div>
          </div>
        ))}
      </div>
      <Tape error={error} levels={levels} plan={plan} position={position} seek={seek}
        markers={markers} begin={() => { if (isPlaying || loading) stop(position); }} />
      <div className="transition-controls">
        {cueControl(markers.out, a, setOut)}
        {cueControl(markers.in, b, setIn)}
        {cueControl(markers.target, b, setTarget, true)}
        <LengthControl name="Fade" value={fadeLength} seconds={seconds} max={seconds ? 80 : 32} change={setFade} />
        <LengthControl name="Play on" value={playOn} seconds={seconds} max={seconds ? 120 : 32} change={setTail} />
        <Stepper name="B offset" value={signed(offset) + " ms"}
          down={offset > -250 ? () => change({ nudge: Math.max(-250, offset - 10) }) : null}
          up={offset < 250 ? () => change({ nudge: Math.min(250, offset + 10) }) : null}
          reset={offset ? () => change({ nudge: 0 }) : null} />
      </div>
      <div className="transition-mode">
        <div className="transition-toggles">
          <button type="button" className="transition-toggle" role="switch" aria-checked={canSync && options.sync}
            aria-describedby="transition-speed" disabled={!canSync} onClick={() => change({ sync: !options.sync })}>Beat sync</button>
          <button type="button" className="transition-toggle" role="switch" aria-checked={options.bass}
            onClick={() => change({ bass: !options.bass })}>Bass swap</button>
          {ga && gb && <button type="button" className="transition-units" onClick={() => change(seconds
            ? { fadeSeconds: undefined, tailSeconds: undefined }
            : { fadeSeconds: plan.desired, tailSeconds: Math.min(120, plan.after) })}>
            {seconds ? "Use bars" : "Use seconds"}
          </button>}
          {(!ga || !gb) && <Button className="transition-units" onClick={() => {
            select(!ga ? a : b, false);
            setPanel(true);
            setTab("Analysis");
            setModal(null);
          }}>Check deck {!ga ? "A" : "B"} analysis</Button>}
        </div>
        <small id="transition-speed">{!ga || !gb ? "Seconds · Grid needed for beat sync"
          : reason ? "Original speeds · " + reason : (options.sync ? "Pitch lock · B " + signed(+((speed - 1) * 100).toFixed(2)) + "%" : "Original speeds")}</small>
      </div>
      {(error || saveError) && <p className="transition-error" role="alert">{saveError || error}</p>}
      <div className="transition-footer">
        <div className="transition-facts">
          <span>{a.key && b.key ? a.key + " → " + b.key + " · " : ""}{keyRelation}</span>
          <span>{delta === null ? "BPM difference unavailable" : signed(delta) + " BPM difference"}</span>
        </div>
        <div className="transition-actions">
          {plan.dropAt !== null && plan.dropAt >= 0 && plan.lead + plan.dropAt < total &&
            <Button onClick={() => seek(Math.max(0, plan.lead + plan.dropAt - Math.min(4, plan.barA * 2)))}>Jump to target</Button>}
          <Button icon={BookmarkCheck} disabled={saving || same || duration < 0.25}
            onClick={save}>{same ? "Mix saved" : "Save mix"}</Button>
          {saved && <Button icon={RotateCcw} label="Reset saved mix" disabled={saving} onClick={resetSaved} />}
          {position > 0 && <Button label="Restart preview" icon={RotateCcw} onClick={() => seek(0)} />}
          <Button className="primary" aria-keyshortcuts="Space"
            disabled={unavailable || duration < 0.25} icon={loading ? LoaderCircle : isPlaying ? Square : Play}
            onClick={togglePlay}>
            {loading ? "Cancel playback" : isPlaying ? "Pause preview" : position > 0 && position < total ? "Resume preview" : "Play crossfade"}
          </Button>
        </div>
        <small className="transition-shortcuts"><kbd>Space</kbd> Preview <kbd>Esc</kbd> Close</small>
      </div>
    </Modal>
  );
}
