import "./desktop-shell.css";
import { useState, useRef, useEffect } from "react";
import { VolumeX } from "lucide-react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  Repeat,
  PanelRight,
  CueAdd,
} from "./brand/icons";
import { useApp, Button, Fav, Track, droppedTracks, hasTracks, noteDrop } from "./common";
import { cueStart } from "./cue-standards.mjs";
import { useCueTools } from "./cue-tools";
import { Deck } from "./lanes";

export function Player() {
  const {
    selected: t,
    playing,
    readOnly,
    toggle,
    step,
    audio,
    setPanel,
    panel,
    notify,
    look,
    updateLook,
    byId,
    select,
  } = useApp();
  const tools = useCueTools();
  const previousVolume = useRef(0.72);
  const [volume, setVolume] = useState(0.72),
    [loop, setLoop] = useState(false),
    [drop, setDrop] = useState(false);
  const quantize = look.quantize !== false;
  useEffect(() => {
    const a = audio.current;
    a.volume = volume;
    a.loop = loop && !readOnly;
  }, [volume, loop, readOnly]);
  useEffect(() => {
    const a = audio.current;
    a.onerror = () => {
      if (!a.src || readOnly || t?.away) return;
      if (!a.src.includes("/preview")) {
        const restart = a.dataset.auto === "true";
        a.src = "/preview?id=" + t.id;
        if (restart) a.play().catch(() => {});
      } else notify("Cannot play this file. Check its location and format.");
    };
  }, [t?.id, readOnly, t?.away]);
  return (
    <footer
      className="transport-dock"
      aria-label="Transport Dock"
      data-drop={drop || undefined}
      data-drop-zone="player"
      onDragOver={(e) => {
        if (!hasTracks(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!drop) setDrop(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDrop(false);
      }}
      onDrop={(e) => {
        setDrop(false);
        const track = byId.get(droppedTracks(e)[0]);
        if (!track) return;
        e.preventDefault();
        noteDrop("player");
        // Load paused, at the Load mark or the first memory cue, like a CDJ with auto cue.
        select(track);
        const start = cueStart(track.cues);
        if (start > 0 && audio.current.dataset.id === track.id) audio.current.currentTime = start;
      }}
    >
      {t ? (
        <>
          <div className="now">
            <Track t={t} />
            <Fav t={t} />
          </div>
          <div className="transport">
            <Button
              label="Previous track"
              icon={SkipBack}
              onClick={() => step(-1)}
            />
            <Button
              className="play"
              label={playing ? "Pause" : "Play"}
              icon={playing ? Pause : Play}
              size={20}
              disabled={!playing && (readOnly || t.away)}
              title={readOnly ? "Sign in or renew to play." : t.away ? "Not on this device" : undefined}
              onClick={toggle}
            />
            <Button
              label="Next track"
              icon={SkipForward}
              onClick={() => step(1)}
            />
          </div>
          <Deck t={t} />
          <div className="tools">
            <button
              type="button"
              className="icon quantize"
              aria-pressed={quantize}
              aria-label="Quantize"
              title="Quantize: cues and moves snap to the beat (Shift+Q)"
              onClick={() => updateLook({ ...look, quantize: !quantize })}
            >
              Q
            </button>
            <Button
              className="add-cue"
              label="Add a cue at the playhead (Shift: memory cue)"
              icon={CueAdd}
              size={18}
              disabled={!tools.canEdit(t)}
              onClick={(e) => tools.addCue(t, undefined, e.shiftKey)}
            />
            <Button
              label="Repeat track"
              icon={Repeat}
              className={loop ? "on" : ""}
              onClick={() => setLoop(!loop)}
            />
            {/* The slider opens while the pointer or focus is on the volume control. */}
            <div className="volume">
              <Button
                label={volume ? "Mute" : "Unmute"}
                icon={volume ? Volume2 : VolumeX}
                size={19}
                onClick={() => setVolume(volume ? 0 : previousVolume.current)}
              />
              <input
                aria-label="Volume"
                type="range"
                min="0"
                max="1"
                step=".01"
                value={volume}
                onChange={(e) => {
                  const value = +e.target.value;
                  if (value) previousVolume.current = value;
                  setVolume(value);
                }}
              />
            </div>
            <Button
              label="Toggle track details"
              aria-expanded={panel}
              icon={PanelRight}
              className={panel ? "on" : ""}
              onClick={() => setPanel(!panel)}
            />
          </div>
        </>
      ) : (
        <span>Select a track to start playback.</span>
      )}
    </footer>
  );
}
export {Inspector} from "./inspector";
