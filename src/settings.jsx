import { SelectMenu } from "./select-menu";
import { useRef, useState } from "react";
import {
  Download,
  RotateCcw,
  Palette,
  Database,
  Keyboard,
} from "lucide-react";
import { Check } from "./brand/icons";
import { api, Button, Modal, useApp, modKey } from "./common";
import { appearance, styles, fonts, waveforms, cueColors } from "./appearance.mjs";
import { MatchRulesSwitch } from "./match-rules";
import { version } from "../package.json";

function Appearance() {
  const { look, updateLook } = useApp();
  return (
    <div className="appearance">
      <div className="style-heading">
        <h3>Interface style</h3>
        <button
          onClick={() => updateLook({ ...look, style: appearance().style, font: appearance().font })}
          disabled={look.style === appearance().style && look.font === appearance().font}
        >
          <RotateCcw size={14} /> Reset
        </button>
      </div>
      <div className="style-grid" role="group" aria-label="Interface style">
        {Object.entries(styles).map(([id, name]) => (
          <button
            key={id}
            className="style-card"
            data-style={id}
            aria-pressed={look.style === id}
            onClick={() => updateLook({ ...look, style: id })}
          >
            <span className="style-record" aria-hidden="true" />
            <span className="style-name">{name}</span>
            <span className="style-colors" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {look.style === id && (
              <span className="style-check">
                <Check size={15} strokeWidth={3} />
              </span>
            )}
          </button>
        ))}
      </div>
      <label className="style-font">
        Interface font
        <SelectMenu
          value={look.font}
          onValueChange={(value) => updateLook({ ...look, font: value })}
        >
          {Object.entries(fonts).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectMenu>
      </label>
    </div>
  );
}

// Player preferences: Rekordbox and CDJ-3000 display options.
function PlayerSettings() {
  const { look, updateLook } = useApp();
  const set = (patch) => updateLook({ ...look, ...patch });
  return (
    <div className="player-settings">
      <h3>Player</h3>
      <label className="style-font">
        Waveform colors
        <SelectMenu value={look.waveform ?? "rgb"} onValueChange={(waveform) => set({ waveform })}>
          {Object.entries(waveforms).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectMenu>
      </label>
      <label className="style-font">
        Cue colors
        <SelectMenu value={look.cueColors ?? "colorful"} onValueChange={(value) => set({ cueColors: value })}>
          {Object.entries(cueColors).map(([id, name]) => (
            <option key={id} value={id}>
              {id === "cdj" ? name + " · green hot cues, red memory cues" : name + " · Rekordbox colors"}
            </option>
          ))}
        </SelectMenu>
      </label>
      <label className="style-font">
        Playhead position
        <SelectMenu value={String(look.needle === 50 ? 50 : 25)} onValueChange={(value) => set({ needle: Number(value) })}>
          <option value="25">Left · more of what comes next</option>
          <option value="50">Center</option>
        </SelectMenu>
      </label>
      <label className="style-font">
        Quantize
        <SelectMenu value={look.quantize === false ? "off" : "on"} onValueChange={(value) => set({ quantize: value === "on" })}>
          <option value="on">On · cues snap to the beat grid</option>
          <option value="off">Off</option>
        </SelectMenu>
      </label>
    </div>
  );
}

// Sound vectors let Learned compare how tracks sound (ml/clap.mjs).
function SoundVectors() {
  const { library, job, findSound } = useApp();
  const sound = library.sound;
  if (!sound) return null;
  const running = job.busy && job.kind === "sound";
  return (
    <>
      <p>
        {running
          ? `Finding sound vectors: ${job.done} of ${job.total} tracks…`
          : !sound.available
            ? "Sound comparison is not installed, so Learned uses key and tempo only. See ml/README.md."
            : sound.pending
              ? `${sound.count} ${sound.count === 1 ? "track has" : "tracks have"} a sound vector; ${sound.pending} ${sound.pending === 1 ? "needs" : "need"} one. It takes about a second a track. Learn again afterwards.`
              : `All ${sound.count} tracks have a sound vector.`}
      </p>
      {sound.available && sound.pending > 0 && (
        <Button disabled={job.busy || job.paused} onClick={() => findSound()}>
          Find sound vectors
        </Button>
      )}
    </>
  );
}

// Learn the Learned rules from the library's ordered playlists.
function NextTrackRules() {
  const { library, learnRules, job } = useApp();
  const rules = library.matchRules ?? {};
  const playlists = library.lists.filter(
    (l) => !l.demo && l.chapters?.flatMap((c) => c.ids).length > 1,
  );
  const [skip, setSkip] = useState(() => new Set(rules.skip ?? []));
  const [learning, setLearning] = useState(false);
  const [text, setText] = useState(rules.last?.reason ?? "");
  async function run() {
    setLearning(true);
    setText("");
    try {
      setText(await learnRules([...skip]));
    } catch (e) {
      setText(e.message || "Could not learn from your playlists. Try again.");
    } finally {
      setLearning(false);
    }
  }
  return (
    <>
      <h3>Next-track rules</h3>
      <p>
        Classic ranks matches with Srāva's rules. Learned tunes the ranking to
        the order you play tracks in your playlists.
      </p>
      <MatchRulesSwitch />
      <SoundVectors />
      {playlists.length > 0 && (
        <>
          <p>Skip playlists that are not in play order:</p>
          <div className="learn-skip">
            {playlists.map((l) => (
              <label key={l.id}>
                <input
                  type="checkbox"
                  checked={skip.has(l.name)}
                  onChange={(e) => {
                    const next = new Set(skip);
                    if (e.target.checked) next.add(l.name);
                    else next.delete(l.name);
                    setSkip(next);
                  }}
                />
                {l.name}
              </label>
            ))}
          </div>
        </>
      )}
      <Button disabled={learning || job.busy || job.paused} onClick={run}>
        {learning ? "Learning from your playlists…" : "Learn from my playlists"}
      </Button>
      {text && (
        <p className="learn-result" role="status">
          {text}
        </p>
      )}
    </>
  );
}

import { AccountSettings } from "./account";
import { UserRound } from "lucide-react";
export function SettingsDialog() {
  const { library, job, measureAudio, account, modal, theme, setModal } = useApp();
  const [section, setSection] = useState(modal?.section || "Appearance");
  const [saving, setSaving] = useState(false);
  const [backupError, setBackupError] = useState("");
  const preparing = useRef(false);

  async function saveBackup() {
    if (preparing.current) return;
    preparing.current = true;
    setSaving(true);
    setBackupError("");
    try {
      const { url } = await api("library-backup");
      const link = document.createElement("a");
      link.href = url;
      link.download = "Svara-Library.svara";
      link.click();
    } catch (error) {
      setBackupError(error.message || "Could not prepare the backup. Try again.");
    } finally {
      preparing.current = false;
      setSaving(false);
    }
  }
  return (
    <Modal title="Settings">
      {theme.linear && <Button onClick={()=>setModal(null)}>Back to app</Button>}
      <div
        className="settings-sections"
        role="group"
        aria-label="Settings sections"
      >
        {[
          ...(account.enabled ? [["Account", UserRound]] : []),
          ["Appearance", Palette],
          ["Library", Database],
          ["Shortcuts", Keyboard],
        ].map(([name, Icon]) => (
          <button
            key={name}
            aria-pressed={section === name}
            onClick={() => setSection(name)}
          >
            <Icon size={16} />
            {name}
          </button>
        ))}
      </div>
      {section === "Account" ? <AccountSettings /> : section === "Appearance" ? (
        <>
          <label className="style-font">
            Window layout
            <SelectMenu aria-label="Window layout" value={theme.mode} onValueChange={theme.setMode}>
              <option value="linear">Compact</option>
              <option value="legacy">Legacy</option>
            </SelectMenu>
          </label>
          <Appearance />
          <PlayerSettings />
        </>
      ) : section === "Library" ? (
        <>
          <h3>Local library</h3>
          <p className="path">{library.dir}</p>
          <h3>Audio measurements</h3>
          <p>
            {job.busy && job.kind === "profiles"
              ? `Measuring ${job.done} of ${job.total} tracks…`
              : library.pendingProfiles > 0
                ? `${library.pendingProfiles} ${library.pendingProfiles === 1 ? "track needs" : "tracks need"} new or updated measurements. Track edits and cues stay unchanged.`
                : "No tracks waiting for audio measurements."}
          </p>
          <Button
            disabled={job.busy || !library.pendingProfiles}
            onClick={() => measureAudio()}
          >
            Measure existing tracks
          </Button>
          <NextTrackRules />
          <h3>Library backup</h3>
          <p>Save your sets, playlists, edits, and settings. Keep audio from linked folders in its original location.</p>
          <Button icon={Download} disabled={saving || job.busy} onClick={saveBackup}>
            {saving ? "Preparing backup…" : "Save library backup"}
          </Button>
          {backupError && <p role="alert">{backupError}</p>}
        </>
      ) : (
        <>
          <h3>Keyboard shortcuts</h3>
          <p>
            Space · Play or pause
            <br />J / K or ↓ / ↑ · Next or previous track
            <br />P · Switch instant preview on or off
            <br />Q · Play the selection next
            <br />A · Add to the last open DJ set
            <br />B · Put the selection in the basket
            <br />H · Change favorite status
            <br />1–8 · Play from hot cue A–H, or set it at the playhead
            <br />Shift 1–8 · Delete hot cue A–H
            <br />M · Add a memory cue at the playhead
            <br />Shift Q · Switch quantize on or off
            <br />G · Open or close the beat grid
            <br />← / → in the player · Move one beat (Shift: one bar)
            <br />{modKey} + scroll in the player · Zoom the waveform
            <br />{modKey} Z · Undo the last cue or grid change
            <br />C · Inspect cues
            <br />{modKey} K · Search tracks or type &gt; for commands
            <br />{modKey} {"\\"} · Show or hide the library
            <br />{modKey} I · Show or hide the inspector
            <br />{modKey} Shift Q · Show or hide the queue
            <br />Esc · Close a panel or clear the selection
            <br />{modKey} + click · Select multiple tracks
            <br />
            Shift + click · Select a range
          </p>
          <p>
            Srāva {version} · Local analysis
            <br />
            Genre, mood and cue positions are estimates.
          </p>
        </>
      )}
    </Modal>
  );
}
