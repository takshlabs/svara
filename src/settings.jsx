import { useState } from "react";
import {
  Check,
  Download,
  RotateCcw,
  Palette,
  Database,
  Keyboard,
} from "lucide-react";
import { api, Button, Modal, useApp, modKey } from "./common";
import { appearance, styles, fonts } from "./appearance.mjs";
import { version } from "../package.json";

function Appearance() {
  const { look, updateLook } = useApp();
  return (
    <div className="appearance">
      <div className="style-heading">
        <h3>Interface style</h3>
        <button
          onClick={() => updateLook(appearance())}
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
        <select
          value={look.font}
          onChange={(e) => updateLook({ ...look, font: e.target.value })}
        >
          {Object.entries(fonts).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function SettingsDialog() {
  const { library, change, job, measureAudio } = useApp();
  const [section, setSection] = useState("Appearance");
  const [saving, setSaving] = useState(false);
  const [backupError, setBackupError] = useState("");

  async function saveBackup() {
    setSaving(true);
    setBackupError("");
    try {
      const { url } = await api("library-backup");
      const link = document.createElement("a");
      link.href = url;
      link.download = "Svara-Library.svara";
      link.click();
    } catch {
      setBackupError("Could not prepare the backup. Try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal title="Settings">
      <div
        className="settings-sections"
        role="group"
        aria-label="Settings sections"
      >
        {[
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
      {section === "Appearance" ? (
        <Appearance />
      ) : section === "Library" ? (
        <>
          <h3>Local library</h3>
          <p className="path">{library.dir}</p>
          <label className="check">
            <input
              type="checkbox"
              checked={library.samples}
              onChange={(e) =>
                change({ action: "samples", value: e.target.checked })
              }
            />{" "}
            Show sample music and sets
          </label>
          <p>Samples in your own playlists and sets stay visible.</p>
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
            <br />↑ / ↓ · Select track
            <br />{modKey} K · Search
            <br />{modKey} + click · Select multiple tracks
            <br />
            Shift + click · Select a range
          </p>
          <p>
            Svara {version} · Local analysis
            <br />
            Genre, mood and cue positions are estimates.
          </p>
        </>
      )}
    </Modal>
  );
}
