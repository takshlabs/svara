import { SelectMenu } from "./select-menu";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  Square,
  RotateCcw,
  LoaderCircle,
  ChevronRight,
  BookmarkCheck,
} from "lucide-react";
import { Play, Pause } from "./brand/icons";
import { Button, Modal, Track, useApp, KeyTag, time } from "./common";
import { match, clamp } from "./music.mjs";
import { transitionPlan, dropTarget } from "./grid.mjs";

import { WaveBars, lightWaveform } from "./waveform";
import { assignSlots, cueLabel } from "./cue-standards.mjs";

function Tape({ levels, plan, position, seek, error }) {
  const { look } = useApp();
  const { lead, duration, total, barA, dropAt, drop, skip } = plan;
  const at = (x) => (100 * x) / Math.max(total, 0.001) + "%";
  const target = dropAt === null ? null : lead + dropAt;
  return (
    <div className="mix-tape">
      <div className="mix-legend">
        <span>A solo · {lead.toFixed(1)} s</span>
        <span>Crossfade · {duration.toFixed(1)} s</span>
        <span>B solo · {plan.tail.toFixed(1)} s</span>
      </div>
      <div
        className="mix-wave"
        style={{ "--bar": at(barA), "--lead": at(lead) }}
      >
        {!error && !levels && duration >= 0.25 && (
          <small className="rendering">Preparing audio…</small>
        )}
        <div
          className="mix-zone"
          style={{ left: at(lead), width: at(duration) }}
        />
        {[0, 1].map((k) => (
          <svg
            key={k}
            viewBox="0 0 960 60"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <WaveBars colors={levels?.colors?.[k]} levels={levels?.peaks?.[k]}
              width={960} height={60} light={lightWaveform(look.style)} mode={look.waveform} />
          </svg>
        ))}
        {target !== null && target >= lead && target < total && (
          <div
            className="mix-marker"
            style={{ left: at(target) }}
            title={drop.label}
          />
        )}
        {skip && (
          <div
            className="mix-skip"
            style={{ left: at(lead + skip.at) }}
            aria-hidden="true"
          />
        )}
        <div className="needle" style={{ left: at(position) }} />
        <input
          type="range"
          aria-label="Seek transition"
          min="0"
          max={total}
          step=".01"
          value={position}
          onChange={(e) => seek(+e.target.value)}
        />
      </div>
      {skip && (
        <small className="mix-skip-note">
          At {time(lead + skip.at)}, preview skips{" "}
          {time(skip.omitted * plan.speed)} of Track B to reach the target.
        </small>
      )}
      <progress aria-label="Transition progress" max={total} value={position} />
      <div className="mix-legend">
        <b>{time(position)}</b>
        {drop ? (
          target >= lead && target < total ? (
            <span>
              {drop.label} · {time(target)}
            </span>
          ) : (
            <span>Target outside preview</span>
          )
        ) : (
          <span>No drop target</span>
        )}
        <b>{time(total)}</b>
      </div>
    </div>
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
  const { audio, library, saveMix } = useApp();
  const saved = library.mixes?.[JSON.stringify([a.id, b.id])];
  const defaults = {
    bars: 8,
    tail: dropTarget(b) ? 8 : 16,
    sync: true,
    bass: true,
    nudge: 0,
  };
  const [options, setOptions] = useState(saved || defaults);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const same = !!saved && JSON.stringify(saved) === JSON.stringify(options);
  async function save() {
    setSaving(true);
    setSaveError("");
    try {
      await saveMix({ from: a.id, to: b.id, options: same ? null : options });
      if (same) {
        stop();
        setOptions(defaults);
      }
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
    lead,
    dropAt,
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
  const isPlaying = state === "playing";
  const loading = state === "loading";
  const suggested = dropTarget(b);
  const info = match(a, b);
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
      node.onended = () => node.disconnect();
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
        if (!res.ok) throw Error((await res.json()).error);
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
        setLevels({ peaks: peaks(res.headers.get("X-Levels")), colors: res.headers.get("X-Wave-Colors")?.split(",") });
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
    prepare(options);
  }, [options]);
  function change(patch) {
    stop();
    setOptions({ ...options, ...patch });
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
  return (
    <Modal wide title="Transition preview">
      <div className="mix-decks">
        {[
          [a, "A", out, ga],
          [b, "B", incoming, gb],
        ].map(([track, id, start, grid]) => (
          <div key={id} className="mix-deck">
            <div className="mini">
              <Track t={track} />
              <KeyTag t={track} />
            </div>
            <div className="mix-caption">
              <b>{id}</b> {time(start)} · {grid?.bpm || track.bpm || "—"} BPM{" "}
              <span>{grid?.source || "No grid"}</span>
            </div>
          </div>
        ))}
      </div>
      <Tape
        error={error}
        levels={levels}
        plan={plan}
        position={position}
        seek={seek}
      />
      <div className="fields">
        {[
          [a, "startA", "Outgoing cue"],
          [b, "startB", "Incoming cue"],
        ].map(([track, key, label]) => (
          <label key={key}>
            {label}
            <SelectMenu
              value={options[key] ?? ""}
              onValueChange={(value) =>
                change({
                  [key]: value === "" ? undefined : +value,
                })
              }
            >
              <option value="">
                {key === "startA" ? "Auto · Mix out" : "Auto · Align to target"}
              </option>
              <option value="0">Track start</option>
              {options[key] > 0 &&
                ![...track.cues, ...(track.suggested || [])].some(
                  (c) => c.time === options[key],
                ) && (
                  <option value={options[key]}>
                    Saved · {time(options[key])}
                  </option>
                )}
              {[
                ...assignSlots(track.cues).map((c) => ({
                  time: c.time,
                  label: cueLabel(c),
                })),
                ...(track.suggested || [])
                  .filter(
                    (c) =>
                      !track.cues.some((x) => Math.abs(x.time - c.time) < 0.1),
                  )
                  .map((c) => ({
                    time: c.time,
                    label: c.name || "Suggested cue",
                  })),
              ]
                .filter((c) => c.time > 0)
                .map((c, i) => (
                  <option key={i} value={c.time}>
                    {c.label} · {time(c.time)}
                  </option>
                ))}
            </SelectMenu>
          </label>
        ))}
        <label>
          Track B target
          <SelectMenu
            value={options.target === null ? "intro" : (options.target ?? "")}
            onValueChange={(value) =>
              change({
                target:
                  value === "intro"
                    ? null
                    : value === ""
                      ? undefined
                      : +value,
                startB: undefined,
              })
            }
          >
            <option value="">
              {suggested
                ? suggested.label + " · " + time(suggested.time)
                : "Auto · Intro"}
            </option>
            <option value="intro">Intro</option>
            {typeof options.target === "number" &&
              !b.cues.some((c) => c.time === options.target) && (
                <option value={options.target}>
                  Manual · {time(options.target)}
                </option>
              )}
            {assignSlots(b.cues).map((c, i) => (
              <option key={i} value={c.time}>
                {cueLabel(c)} · {time(c.time)}
              </option>
            ))}
          </SelectMenu>
        </label>
        <div className="fields">
          {[
            ["bars", "fadeSeconds", "Fade", [4, 8, 16]],
            ["tail", "tailSeconds", "Play on", [4, 8, 16, 32]],
          ].map(([key, secondsKey, label, choices]) => (
            <label key={key}>
              {label}
              <SelectMenu
                aria-label={key === "bars" ? "Transition duration" : "Play on"}
                value={options[secondsKey] === undefined ? options[key] : "saved-seconds"}
                onValueChange={(value) => {
                  if (value !== "saved-seconds") change({ [key]: +value, [secondsKey]: undefined });
                }}
              >
                {options[secondsKey] !== undefined && (
                  <option value="saved-seconds">{options[secondsKey]} seconds</option>
                )}
                {!choices.includes(options[key]) && (
                  <option value={options[key]}>{options[key]} bars</option>
                )}
                {choices.map((n) => (
                  <option key={n} value={n}>
                    {n} bars
                  </option>
                ))}
              </SelectMenu>
            </label>
          ))}
        </div>
      </div>
      <div className="sync-info">
        <label className="check">
          <input
            type="checkbox"
            disabled={!canSync}
            checked={canSync && options.sync}
            onChange={(e) => change({ sync: e.target.checked })}
          />
          Beat sync
        </label>
        <label
          className="check"
          title="Swap bass during the fade. The timing follows the bass levels."
        >
          <input
            type="checkbox"
            checked={options.bass}
            onChange={(e) => change({ bass: e.target.checked })}
          />
          Bass swap
        </label>
        <small>
          {canSync && options.sync
            ? "B " +
              (speed >= 1 ? "+" : "") +
              ((speed - 1) * 100).toFixed(2) +
              "% · Pitch lock"
            : (reason ? reason + " · " : "") + "Original speeds"}
        </small>
      </div>
      <details className="fine-tune">
        <summary>
          <ChevronRight size={15} />
          Adjust timing {options.nudge !== 0 && " · " + options.nudge + " ms"}
        </summary>
        <div className="controls">
          <span>Track B offset</span>
          {[-10, 10].map((n) => (
            <Button
              key={n}
              disabled={Math.abs(options.nudge + n) > 250}
              onClick={() => change({ nudge: options.nudge + n })}
            >
              {n < 0 ? "−10 ms" : "+10 ms"}
            </Button>
          ))}
          <button title="Reset offset" onClick={() => change({ nudge: 0 })}>
            {options.nudge} ms <RotateCcw size={12} />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const seconds = Number(e.currentTarget.elements.seconds.value);
              if (
                Number.isFinite(seconds) &&
                seconds >= 0 &&
                seconds < b.duration
              )
                change({ target: seconds, startB: undefined });
            }}
          >
            <label>
              Target in seconds
              <input
                key={plan.drop?.time}
                name="seconds"
                type="number"
                step="0.001"
                min="0"
                max={Math.floor((b.duration - 0.001) * 1000) / 1000}
                required
                defaultValue={plan.drop?.time.toFixed(3)}
              />
            </label>
            <button className="btn">Set target</button>
          </form>
        </div>
      </details>
      {(saveError || error) && <small role="alert">{saveError || error}</small>}
      <div className="actions">
        <Button
          icon={BookmarkCheck}
          className={same ? "on" : ""}
          title={
            same
              ? "Forget this transition and restore automatic timing"
              : "Save settings for this track pair"
          }
          onClick={save}
          disabled={saving || (!same && (!levels || !!error))}
        >
          {same ? "Reset saved mix" : "Save mix"}
        </Button>
        <small className="mix-score">
          {info.why} · {info.score}/100
        </small>
        <div className="spacer" />
        {dropAt !== null && dropAt >= 0 && dropAt + lead < total && (
          <Button
            onClick={() => seek(Math.max(0, lead + dropAt - plan.barA * 2))}
          >
            Jump to target
          </Button>
        )}
        {isPlaying && (
          <Button
            icon={Pause}
            label="Pause preview"
            onClick={() => stop(position)}
          />
        )}
        {position > 0 && !isPlaying && (
          <Button
            label="Restart preview"
            icon={RotateCcw}
            onClick={() => stop()}
          />
        )}
        <Button
          className="primary"
          disabled={duration < 0.25}
          icon={loading ? LoaderCircle : isPlaying ? Square : Play}
          onClick={loading || isPlaying ? () => stop() : start}
        >
          {loading
            ? "Cancel"
            : isPlaying
              ? "Stop"
              : position > 0 && position < total
                ? "Resume"
                : "Play crossfade"}
        </Button>
      </div>
    </Modal>
  );
}
