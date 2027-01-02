import { SelectMenu } from "./select-menu";
import { useState, useEffect, useMemo, memo } from "react";
import {
  Square,
  Magnet,
  Minus,
  Plus,
  Repeat,
  Link2,
  Unlink,
  RotateCcw,
  LoaderCircle,
  ChevronRight,
  BookmarkCheck,
} from "lucide-react";
import { Play, Pause } from "./brand/icons";
import { api, Button, Modal, Track, useApp, KeyTag, time } from "./common";
import { match } from "./music.mjs";
import { transitionPlan, previewTrack, supported } from "./grid.mjs";

import { PreviewLane, JumpBank } from "./preview-wave";
import { usePreviewAudio } from "./preview-audio";
import {
  previewBeats,
  loopRegion,
  latch,
  previewClock,
} from "./preview-controls.mjs";
import { laneData } from "./deck-draw.mjs";
import "./preview.css";
import { WaveBars, readWave } from "./waveform";
import { assignSlots, cueLabel } from "./cue-standards.mjs";

const Overview = memo(WaveBars);
function Tape({
  levels,
  plan,
  position,
  seek,
  error,
  marks,
  snap,
  loop,
  children,
}) {
  const { look } = useApp();
  const { lead, duration, total, barA, dropAt, drop, skip } = plan;
  const at = (x) => (100 * x) / Math.max(total, 0.001) + "%";
  const target = dropAt === null ? null : lead + dropAt;
  return (
    <div className="mix-tape">
      {children}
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
            <Overview
              colors={levels?.colors?.[k]}
              levels={levels?.peaks?.[k]}
              width={960}
              height={60}
              light={false}
              mode={look.waveform}
            />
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
        {loop && (
          <div
            className="loop-span"
            style={{ left: at(loop.start), width: at(loop.end - loop.start) }}
          />
        )}
        <div className="needle" style={{ left: at(position) }} />
        <input
          type="range"
          aria-label="Seek transition"
          min="0"
          max={total}
          step=".001"
          value={position}
          onPointerDown={(e) => {
            e.currentTarget.dataset.latch = snap && !e.altKey ? "yes" : "no";
          }}
          onKeyDown={(e) => {
            e.currentTarget.dataset.latch = "no";
            if (
              !snap ||
              e.altKey ||
              !marks.length ||
              !["ArrowLeft", "ArrowRight"].includes(e.key)
            )
              return;
            e.preventDefault();
            seek(
              e.key === "ArrowLeft"
                ? (marks.findLast((t) => t < position - 0.001) ?? 0)
                : (marks.find((t) => t > position + 0.001) ?? total),
            );
          }}
          onChange={(e) => {
            const raw = +e.target.value;
            seek(
              e.target.dataset.latch === "yes" && raw > 0 && raw < total - 0.01
                ? latch(marks, raw, plan.beat)
                : raw,
            );
          }}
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
        <b>{previewClock(position)}</b>
        <span>{duration.toFixed(1)} s fade</span>
        {drop ? (
          target >= lead && target < total ? (
            <span>
              {drop.label} · {previewClock(target)}
            </span>
          ) : (
            <span>Target outside preview</span>
          )
        ) : (
          <span>No drop target</span>
        )}
        <b>{previewClock(total)}</b>
      </div>
    </div>
  );
}
async function loadDeck(track, signal) {
  const { detail, analysis } = await api(
    "transition-deck",
    { id: track.id },
    signal,
  );
  const lane = laneData(
    {
      detail: detail && { rate: detail.rate, bytes: readWave(detail.data) },
      rgb: readWave(track.rgbOverview),
      wave: readWave(track.overview),
    },
    track.duration,
  );
  return { ...previewTrack(track, analysis), lane };
}

export function Preview({ a: first, b: second, audition }) {
  const { audio, library, saveMix, look } = useApp();
  const [decks, setDecks] = useState(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([first, second].map((t) => loadDeck(t, controller.signal)))
      .then((result) => {
        if (!controller.signal.aborted) setDecks(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setProblem(e.message);
      });
    return () => controller.abort();
  }, [first.id, second.id]);
  const [a, b] = decks ?? [first, second];
  const [snap, setSnap] = useState(true);
  const [align, setAlign] = useState(false);
  const [span, setSpan] = useState(16);
  const saved = library.mixes?.[JSON.stringify([a.id, b.id])];
  const defaults = {
    bars: 8,
    tail: 8,
    exactCues: true,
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
        invalidate(false);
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
  const marks = useMemo(() => previewBeats(a, b, plan), [a, b, plan]);
  const {
    position,
    loop,
    levels,
    error,
    isPlaying,
    loading,
    start,
    stop,
    seek,
    scrub,
    repeat,
    invalidate,
  } = usePreviewAudio({
    audio,
    plan,
    marks,
    a,
    b,
    options,
    ready: !!decks,
    audition,
  });
  const suggested = plan.suggested;
  const info = useMemo(() => match(a, b), [a, b]);
  function change(patch, keep = false) {
    invalidate(keep);
    setSaveError("");
    setOptions((old) => ({ ...old, ...patch }));
  }
  function cue(deck, value) {
    change({ [deck ? "startB" : "startA"]: value, exactCues: true }, true);
  }
  const region = (n) =>
    loopRegion(marks, loop?.start ?? position, n, plan.beat);
  if (!decks)
    return (
      <Modal wide title="Transition preview">
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <p
            role="status"
            className="rendering"
            style={{ position: "static", transform: "none" }}
          >
            Checking both beat grids…
          </p>
        )}
      </Modal>
    );
  return (
    <Modal wide title="Transition preview">
      <div className="mix-decks">
        {[
          [a, "A", out, ga],
          [b, "B", incoming, gb],
        ].map(([track, id, start, grid]) => (
          <div key={id} className="mix-deck" data-deck={id}>
            <div className="mini">
              <b className="deck-letter">{id}</b>
              <Track t={track} />
              <KeyTag t={track} />
            </div>
            <div className="mix-caption">
              <b>{grid?.bpm || track.bpm || "—"} BPM</b>
              <span>
                {!grid
                  ? "No grid"
                  : supported(
                        track,
                        start,
                        start + duration * (id === "B" ? speed : 1),
                      )
                    ? grid.source + " grid"
                    : "Weak grid"}
              </span>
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
        marks={marks}
        snap={snap}
        loop={loop}
      >
        <div className="roll-tools">
          <button
            aria-pressed={snap && !!marks.length}
            disabled={!marks.length}
            onClick={() => setSnap(!snap)}
            title="Snap to the nearest beat. Hold Alt to move freely."
          >
            <Magnet size={14} />
            Snap to grid
          </button>
          <button
            aria-pressed={align}
            onClick={() => setAlign(!align)}
            title="Move one track at a time"
          >
            {align ? <Unlink size={14} /> : <Link2 size={14} />}Move cues
          </button>
          <small>
            {align
              ? "Drag one waveform to move its cue."
              : "Drag to scrub · Shift to move a cue · Alt for free movement"}
          </small>
          <div className="spacer" />
          <button
            aria-label="Zoom out"
            disabled={span >= 64}
            onClick={() => setSpan(span * 2)}
          >
            <Minus size={15} />
          </button>
          <span>{span} beats</span>
          <button
            aria-label="Zoom in"
            disabled={span <= 4}
            onClick={() => setSpan(span / 2)}
          >
            <Plus size={15} />
          </button>
        </div>
        {decks.map((track, deck) => (
          <PreviewLane
            key={deck}
            {...{ track, deck, plan, position, span, align, snap, scrub, loop }}
            mode={look.waveform}
            commit={(value) => cue(deck, value)}
          />
        ))}
      </Tape>
      <div className="pad-console">
        <JumpBank
          track={a}
          start={out}
          id="A"
          manual={options.startA !== undefined}
          reset={() => cue(0, undefined)}
          commit={(value) => cue(0, value)}
        />
        <div className="mix-loop">
          <strong>
            <Repeat size={13} /> Mix loop
            {loop && " · " + loop.size + (loop.size === 1 ? " beat" : " beats")}
          </strong>
          <div className="loop-pads">
            {[1, 2, 4, 8, 16].map((n) => (
              <button
                key={n}
                aria-label={"Loop " + n + (n === 1 ? " beat" : " beats")}
                disabled={!levels || !region(n)}
                aria-pressed={loop?.size === n}
                onClick={() => repeat(loop?.size === n ? null : region(n))}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="loop-edit">
            <button
              disabled={!loop || loop.size <= 1}
              aria-label="Halve loop"
              onClick={() => repeat(region(loop.size / 2))}
            >
              ½
            </button>
            <button disabled={!loop} onClick={() => repeat(null)}>
              Exit loop
            </button>
            <button
              disabled={!loop || loop.size >= 32 || !region(loop.size * 2)}
              aria-label="Double loop"
              onClick={() => repeat(region(loop.size * 2))}
            >
              2×
            </button>
          </div>
        </div>
        <JumpBank
          track={b}
          start={plan.downbeat}
          id="B"
          manual={options.startB !== undefined}
          reset={() => cue(1, undefined)}
          commit={(value) => cue(1, value)}
        />
      </div>
      <div className="fields mix-fields">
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
                  exactCues: true,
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
                    Custom · {time(options[key])}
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
                  value === "intro" ? null : value === "" ? undefined : +value,
                startB: undefined,
              })
            }
          >
            <option value="">
              {suggested
                ? suggested.label + " · " + previewClock(suggested.time)
                : "Auto · Intro"}
            </option>
            <option value="intro">Intro</option>
            {typeof options.target === "number" &&
              !b.cues.some((c) => c.time === options.target) && (
                <option value={options.target}>
                  Target · {previewClock(options.target)}
                </option>
              )}
            {[b.analysis?.drop, ...(b.analysis?.alternatives || [])]
              .filter(
                (t) =>
                  t &&
                  t !== suggested?.time &&
                  t !== options.target &&
                  !b.cues.some((c) => c.time === t),
              )
              .map((t) => (
                <option key={t} value={t}>
                  Bass rise · {previewClock(t)}
                </option>
              ))}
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
                value={
                  options[secondsKey] === undefined
                    ? options[key]
                    : "saved-seconds"
                }
                onValueChange={(value) => {
                  if (value !== "saved-seconds")
                    change({ [key]: +value, [secondsKey]: undefined });
                }}
              >
                {options[secondsKey] !== undefined && (
                  <option value="saved-seconds">
                    {options[secondsKey]} seconds
                  </option>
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
