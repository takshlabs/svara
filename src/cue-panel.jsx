// The Cues tab and the cue dialog. Hot cues A–H (I–P when used) are pads, as on a CDJ-3000; below them every cue is
// listed by time with its bar.beat position. All changes go through useCueTools, so each one can be undone.
import { useMemo, useState } from "react";
import { Pencil, Trash2, WandSparkles } from "lucide-react";
import { CueAdd } from "./brand/icons";
import { Button, Modal, useApp } from "./common";
import { SelectMenu } from "./select-menu";
import { barBeatAt, barBeatLabel, beatGrid } from "./beatgrid.mjs";
import {
  HOT_SLOTS,
  PAD_SLOTS,
  REKORDBOX_PALETTE,
  assignSlots,
  cueKind,
  cueRgb,
  inkOn,
  isHot,
  isLoop,
  kindName,
  rgbCss,
  slotLetter,
  validRgb,
} from "./cue-standards.mjs";
import { cuesFor } from "./music.mjs";
import { positionOnGrid } from "./grid.mjs";
import { clock, useCueTools } from "./cue-tools";

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
const exact = (seconds) => {
  const ms = Math.round(seconds * 1000);
  return Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0") + "." + String(ms % 1000).padStart(3, "0");
};

function cueStyle(cue, mode) {
  const rgb = cueRgb(cue, mode);
  return { "--cue": rgbCss(rgb), "--cue-ink": inkOn(rgb) };
}

function Pad({ t, cues, num, mode, active, where }) {
  const { setModal, readOnly } = useApp();
  const tools = useCueTools();
  const index = cues.findIndex((c) => isHot(c) && c.num === num);
  const cue = cues[index];
  const letter = slotLetter(num);
  const key = num < PAD_SLOTS ? ` (${num + 1})` : "";
  if (!cue)
    return (
      <button
        type="button"
        className="pad empty"
        disabled={!active || readOnly}
        title={active ? `Set hot cue ${letter} at the playhead${key}` : `Hot cue ${letter} is empty`}
        aria-label={`Set hot cue ${letter}`}
        onClick={() => tools.setHot(t, num)}
      >
        <b>{letter}</b>
      </button>
    );
  return (
    <button
      type="button"
      className={"pad" + (isLoop(cue) ? " loop" : "")}
      style={cueStyle(cue, mode)}
      title={`${kindName(cue)}${cue.name ? " · " + cue.name : ""} · ${where(cue.time)}${key}. Shift-click to delete.`}
      aria-label={`Hot cue ${letter}${cue.name ? ", " + cue.name : ""}`}
      onClick={(e) => (e.shiftKey ? tools.deleteCue(t, index) : tools.pressHot(t, num))}
      onContextMenu={(e) => {
        e.preventDefault();
        setModal({ type: "cue", t, c: cue, i: index });
      }}
    >
      <b>{letter}</b>
    </button>
  );
}

function CueRow({ t, c, i, mode, where }) {
  const { setModal, readOnly } = useApp();
  const tools = useCueTools();
  const kind = cueKind(c);
  return (
    <div className="cue" data-kind={kind}>
      <button
        type="button"
        className="cue-badge"
        data-kind={isHot(c) ? "hot" : "memory"}
        style={cueStyle(c, mode)}
        title="Play from this cue"
        aria-label={`Play from ${lower(kindName(c))}`}
        onClick={() => tools.jump(t, c, true)}
      >
        {isHot(c) ? slotLetter(c.num) : ""}
      </button>
      <span className="cue-at" title={exact(c.time) + (isLoop(c) ? " – " + exact(c.end) : "")}>
        <b>{where(c.time)}</b>
        <small>{clock(c.time)}</small>
      </span>
      <input
        key={c.name ?? ""}
        aria-label="Cue name"
        defaultValue={c.name}
        placeholder={kindName(c)}
        maxLength={300}
        readOnly={readOnly}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.currentTarget.value = c.name ?? "";
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          const name = e.currentTarget.value.trim();
          if (name !== (c.name ?? "")) tools.changeCue(t, i, { name }, `Renamed the ${lower(kindName(c))}`);
        }}
      />
      <Button icon={Pencil} size={14} label="Edit cue" onClick={() => setModal({ type: "cue", t, c, i })} />
      <Button icon={Trash2} size={14} label="Delete cue" disabled={readOnly} onClick={() => tools.deleteCue(t, i)} />
    </div>
  );
}

export function CuePanel({ t, active }) {
  const { look, readOnly, changeCues, setModal } = useApp();
  const tools = useCueTools();
  const cues = useMemo(() => assignSlots(t.cues ?? []), [t.cues]);
  const grid = beatGrid(t);
  const where = (time) => barBeatLabel(barBeatAt(grid, time)) || clock(time);
  const mode = look.cueColors === "cdj" ? "cdj" : "colorful";
  const [more, setMore] = useState(false);
  const usesMore = cues.some((c) => isHot(c) && c.num >= PAD_SLOTS);
  const slots = Array.from({ length: more || usesMore ? HOT_SLOTS : PAD_SLOTS }, (_, i) => i);
  const rows = cues.map((c, i) => ({ c, i })).sort((a, b) => a.c.time - b.c.time || a.i - b.i);
  const suggestions = t.suggested ?? cuesFor(t.duration, t.bpm, t.phase, t.drop || undefined);
  const status = t.cueConflict
    ? "Rekordbox XML · Review required"
    : t.edits?.includes("cues")
      ? "Rekordbox XML · Local cue edits"
      : t.rekordbox?.marks?.length
        ? "Rekordbox XML · Imported cues"
        : cues.length
          ? `${cues.length} ${cues.length === 1 ? "cue" : "cues"} in the library`
          : "";
  function addSuggestions() {
    const extra = suggestions.filter((s) => !cues.some((c) => Math.abs(c.time - s.time) < 0.15));
    if (!extra.length) return;
    changeCues(
      t,
      [
        ...cues,
        ...extra.map((s) => ({ ...s, time: positionOnGrid(t, s.time, true), type: 0, num: -1, suggested: true })),
      ].sort((a, b) => a.time - b.time),
      `Added ${extra.length} suggested memory ${extra.length === 1 ? "cue" : "cues"}`,
    );
  }
  return (
    <div className="cue-panel">
      <div className="cue-pads" role="group" aria-label="Hot cues">
        {slots.map((num) => (
          <Pad key={num} t={t} cues={cues} num={num} mode={mode} active={active} where={where} />
        ))}
      </div>
      <div className="cueControls">
        <Button icon={CueAdd} size={15} disabled={!active} title="Hot cue in the next free pad (Shift: memory cue)" onClick={(e) => tools.addCue(t, undefined, e.shiftKey)}>
          Add cue
        </Button>
        <Button disabled={!active} title="Memory cue at the playhead (M)" onClick={() => tools.addMemory(t)}>
          Memory cue
        </Button>
        <Button
          icon={WandSparkles}
          size={14}
          label="Add suggested cues"
          disabled={readOnly || !suggestions.length || t.tempoVariable}
          onClick={addSuggestions}
        />
        {!usesMore && (
          <button
            type="button"
            className="pad-range"
            aria-pressed={more}
            title="Show hot cues I–P (Rekordbox Performance mode)"
            onClick={() => setMore(!more)}
          >
            I–P
          </button>
        )}
      </div>
      {rows.length ? (
        <div className="cue-list">
          {rows.map(({ c, i }) => (
            <CueRow key={i + "-" + c.time + "-" + c.num + "-" + c.name} t={t} c={c} i={i} mode={mode} where={where} />
          ))}
        </div>
      ) : (
        <p className="minor">
          No cues yet. {active ? "Select a pad, press 1–8, or press M at the playhead." : "Play the track to set cues."}
        </p>
      )}
      {status && (
        <p
          className="minor cue-status"
          title={t.cueConflict ? "Compare local cue edits with the Rekordbox snapshot before export." : undefined}
        >
          {status}
        </p>
      )}
      {cues.length > 0 && (
        <Button disabled={readOnly || t.away} onClick={(e) => setModal({ type: "export", anchor: e.currentTarget, name: t.title, ids: [t.id] })}>
          Export track with cues
        </Button>
      )}
    </div>
  );
}

const sameRgb = (a, b) => validRgb(a) && validRgb(b) && a.every((v, i) => v === b[i]);

export function CueDialog({ m }) {
  const { byId, setModal, changeCues, readOnly } = useApp();
  const t = byId.get(m.t.id) ?? m.t;
  const cues = assignSlots(t.cues ?? []);
  const cue = cues[m.i] ?? m.c;
  const [color, setColor] = useState(validRgb(cue.color) ? cue.color : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => setModal(null);
  async function apply(list, label) {
    setBusy(true);
    setError("");
    try {
      await changeCues(t, list, label);
      close();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  function save(e) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    const time = Number(d.time),
      end = d.end === "" ? NaN : Number(d.end),
      num = Number(d.num);
    if (!(time >= 0) || (t.duration > 0 && time >= t.duration)) return setError("Enter a start inside the track.");
    if (Number.isFinite(end) && end <= time) return setError("The loop end must be later than the start.");
    if (num >= 0 && cues.some((c, i) => i !== m.i && isHot(c) && c.num === num))
      return setError(`Hot cue ${slotLetter(num)} is in use. Choose a free slot.`);
    const next = {
      ...cue,
      name: String(d.name ?? "").trim(),
      time,
      num,
      type: Number.isFinite(end) ? 4 : cue.type === 4 ? 0 : (cue.type ?? 0),
      suggested: false,
    };
    if (Number.isFinite(end)) next.end = end;
    else delete next.end;
    if (color) next.color = [...color];
    else delete next.color;
    apply(
      cues.map((c, i) => (i === m.i ? next : c)),
      `Saved the ${lower(kindName(next))}`,
    );
  }
  const preview = { ...cue, ...(color ? { color } : { color: undefined }) };
  return (
    <Modal title={`Edit ${lower(kindName(cue))}`} error={error}>
      <form className="cue-form" onSubmit={save}>
        <label>
          Name
          <input name="name" defaultValue={cue.name} maxLength={300} placeholder={kindName(cue)} />
        </label>
        <div className="fields">
          <label>
            Start (seconds)
            <input
              type="number"
              min="0"
              max={Math.max(0, t.duration - 0.001)}
              step="any"
              name="time"
              required
              defaultValue={cue.time}
            />
          </label>
          <label>
            Loop end (seconds)
            <input type="number" min="0" max={t.duration} step="any" name="end" defaultValue={isLoop(cue) ? cue.end : ""} />
          </label>
        </div>
        <label>
          Rekordbox slot
          <SelectMenu name="num" defaultValue={isHot(cue) ? cue.num : -1}>
            <option value={-1}>Memory cue</option>
            {Array.from({ length: HOT_SLOTS }, (_, i) => (
              <option value={i} key={i}>
                Hot cue {slotLetter(i)}
              </option>
            ))}
          </SelectMenu>
        </label>
        <fieldset className="cue-colors">
          <legend>Color</legend>
          <button
            type="button"
            className="swatch auto"
            aria-pressed={!color}
            title="Rekordbox default"
            aria-label="Rekordbox default color"
            style={cueStyle({ ...preview, color: undefined }, "colorful")}
            onClick={() => setColor(null)}
          />
          {REKORDBOX_PALETTE.map((p) => (
            <button
              type="button"
              key={p.name}
              className="swatch"
              title={p.name}
              aria-label={p.name}
              aria-pressed={sameRgb(color, p.rgb)}
              style={{ "--cue": rgbCss(p.rgb) }}
              onClick={() => setColor([...p.rgb])}
            />
          ))}
        </fieldset>
        <div className="actions">
          <button
            type="button"
            className="danger"
            disabled={busy || readOnly}
            onClick={() => apply(cues.filter((_, i) => i !== m.i), `Deleted the ${lower(kindName(cue))}`)}
          >
            Delete
          </button>
          <span />
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || readOnly}>
            Save cue
          </button>
        </div>
      </form>
    </Modal>
  );
}
