import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button, time, useApp } from "./common";

const chosicUrl = "https://www.chosic.com/music-genre-finder/";
const metric = (value, unit, digits = 1) =>
  Number.isFinite(value) ? `${value.toFixed(digits)} ${unit}` : "Unavailable";

function SignalMeter({value,min=0,max=100}){
 if(!Number.isFinite(value))return null;
 const percent=Math.max(0,Math.min(100,100*(value-min)/(max-min)));
 return <span className="signal-meter" aria-hidden="true"><i style={{width:percent+"%"}}/></span>
}

export function AudioMeasurements({ track: t }) {
  const { job, measureAudio,notify,readOnly } = useApp();
  const p = t.audioProfile;
  const spectrum = !t.audioProfilePending && p?.spectrum;
  const upper = spectrum ? spectrum.upperHz / 1000 : null;
  return (
    <section className="audio-measurements" aria-labelledby="audio-measurements-heading">
      <h3 id="audio-measurements-heading">Audio measurements <small>Local file</small></h3>
      {Number.isFinite(t.db) && <dl className="audit">
        <dt>RMS</dt><dd>{metric(t.db,"dBFS")}<SignalMeter value={t.db} min={-60} max={0}/></dd>
        {t.peak>0&&<><dt>Crest factor</dt><dd>{metric(20*Math.log10(t.peak)-t.db,"dB")}</dd></>}
      </dl>}
      {p ? (
        <>
          <dl className="audit">
            <dt title="Integrated, gated loudness across the original audio channels">Integrated loudness</dt>
            <dd>{metric(p.integratedLufs, "LUFS")}<SignalMeter value={p.integratedLufs} min={-60} max={0}/></dd>
            <dt title="Variation in short-term loudness, not the difference between peak and RMS">Loudness range</dt>
            <dd>{metric(p.loudnessRangeLu, "LU")}</dd>
            <dt title="Estimated maximum level between digital samples">True peak</dt>
            <dd>{metric(p.truePeakDbtp, "dBTP")}</dd>
          </dl>
          <p className="minor">EBU R128 loudness · original audio channels</p>
          {spectrum && (
            <>
              <dl className="audit">
                <dt>Low · 20–250 Hz</dt><dd>{metric(spectrum.low, "%")}<SignalMeter value={spectrum.low}/></dd>
                <dt>Mid · 250 Hz–{Math.min(2, upper)} kHz</dt><dd>{metric(spectrum.mid, "%")}<SignalMeter value={spectrum.mid}/></dd>
                {upper > 2 && <><dt>High · 2–{upper} kHz</dt><dd>{metric(spectrum.high, "%")}<SignalMeter value={spectrum.high}/></dd></>}
                <dt title="Power-weighted average frequency of the measured bands">Spectral centroid</dt>
                <dd>{metric(spectrum.centroidHz, "Hz", 0)}</dd>
              </dl>
              <p className="minor">Spectral power · {spectrum.channels === 1 ? "mono source" : `${spectrum.channels} original channels`} · 20 Hz–{upper} kHz</p>
            </>
          )}
          {!spectrum && !t.audioProfilePending && <p className="minor">Not enough usable signal to measure the spectrum.</p>}
        </>
      ) : null}
      {p && !t.audioProfilePending && !t.away && <Button disabled={job.busy||job.paused||readOnly} title="Measure loudness and spectrum again" onClick={()=>measureAudio(t.id,true).catch(e=>notify(e.message))}>Re-analyze</Button>}
      {(!p || t.audioProfilePending) && (
        <>
          <p className="minor">{p ? "Remeasure to upgrade this track to the full-band spectrum." : "This file has not been measured yet."}</p>
          <Button disabled={job.busy||job.paused||readOnly||t.away} onClick={() => measureAudio(t.id).catch(e=>notify(e.message))}>Measure this track</Button>
        </>
      )}
    </section>
  );
}

export function CatalogCheck({ track: t }) {
  const { edit, notify } = useApp();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ref = t.chosic;
  const link = ref ? chosicUrl + "?track=" + ref.id : chosicUrl;
  const target = window.webkit?.messageHandlers?.save ? undefined : "_blank";
  const query = [t.artist !== "Unknown artist" && t.artist, t.title].filter(Boolean).join(" — ");
  const localBpm = t.detectedBpm;
  const localKey = t.detectedKey;
  const tempoDelta = (factor) => Math.abs(ref.bpm * factor - localBpm);
  const tempoNote = ref?.bpm && localBpm
    ? tempoDelta(1) <= 1 ? "Within 1 BPM of local estimate"
      : [0.5, 2].some((factor) => tempoDelta(factor) <= 1) ? "Half/double-time of local estimate"
        : `Local estimate: ${localBpm} BPM`
    : null;
  async function save(chosic) {
    setSaving(true);
    setError("");
    try {
      await edit([t.id], { chosic });
      setEditing(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="catalog-check" role="group" aria-labelledby="catalog-check-heading">
      <h3 id="catalog-check-heading">Chosic reference</h3>
      <p className="minor">Catalog data, not a second measurement of this file. Choose the exact mix or edit; saved results never replace local data.</p>
      <div className="catalog-actions">
        <a className="link" href={link} target={target} rel="noreferrer">
          {ref ? "Open saved result" : "Open Chosic"} <ExternalLink size={13} />
        </a>
        <Button onClick={async () => {
          try { await navigator.clipboard.writeText(query); notify("Artist and title copied"); }
          catch { notify("Search Chosic for: " + query); }
        }}>Copy artist + title</Button>
      </div>
      {ref && !editing && (
        <>
          <dl className="audit">
            {ref.bpm && <><dt>Catalog tempo</dt><dd>{ref.bpm} BPM{tempoNote && <small>{tempoNote}</small>}</dd></>}
            {ref.key && <><dt>Catalog key</dt><dd>{ref.key}{localKey && <small>{ref.key === localKey ? "Matches local estimate" : `Local estimate: ${localKey}`}</small>}</dd></>}
            {ref.genre && <><dt>Catalog genre</dt><dd>{ref.genre}</dd></>}
            {ref.duration && <><dt>Catalog duration</dt><dd>{time(ref.duration)}</dd></>}
          </dl>
          {ref.duration && Math.abs(ref.duration - t.duration) > 3 && (
            <p className="minor">Different duration — check the mix or edit.</p>
          )}
        </>
      )}
      {editing ? (
        <form className="catalog-form" onSubmit={(e) => {
          e.preventDefault();
          void save(Object.fromEntries(new FormData(e.currentTarget)));
        }}>
          <label className="catalog-wide">Track link<input name="link" type="url" placeholder="Chosic result or Spotify track URL" defaultValue={ref ? link : ""} maxLength={1000} required /></label>
          <label>BPM<input name="bpm" inputMode="decimal" defaultValue={ref?.bpm} /></label>
          <label>Key<input name="key" placeholder="e.g. 10B" defaultValue={ref?.key} /></label>
          <label>Duration<input name="length" placeholder="e.g. 5:20" defaultValue={ref?.duration ? time(ref.duration) : ""} /></label>
          <label>Genre<input name="genre" defaultValue={ref?.genre} maxLength={300} /></label>
          <div className="catalog-actions catalog-wide">
            <Button type="submit" disabled={saving}>Save reference</Button>
            <Button disabled={saving} onClick={() => { setEditing(false); setError(""); }}>Cancel</Button>
            {ref && <Button disabled={saving} onClick={() => save(null)}>Remove reference</Button>}
          </div>
        </form>
      ) : <Button onClick={() => setEditing(true)}>{ref ? "Edit reference" : "Add catalog result"}</Button>}
      {error && <p role="alert" className="minor">{error}</p>}
    </section>
  );
}
