import { SelectMenu } from "./select-menu";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  FileMusic,
  Upload,
} from "lucide-react";
import { FolderOpen, X } from "./brand/icons";
import { api, Button, useApp } from "./common";

const choices = [
  {
    role: "music",
    mode: "music-folder",
    title: "Music",
    hint: "Select the folder that contains your tracks.",
    button: "Choose folder",
    browserButton: "Choose music files",
    icon: FolderOpen,
    accept:
      "audio/*,.mp3,.flac,.wav,.aif,.aiff,.m4a,.ogg,.aac,.opus,.wma,.ape,.wv,.caf,.alac",
  },
  {
    role: "xml",
    mode: "rekordbox-xml",
    title: "Rekordbox",
    hint: "In Rekordbox, select File → Export Collection in xml format.",
    button: "Choose XML",
    browserButton: "Choose XML",
    icon: FileMusic,
    accept: ".xml",
  },
];

export const exportedAt = (time) =>
  new Date(time).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function useRekordboxExports(enabled = true) {
  const [found, setFound] = useState([]);
  const [scan, setScan] = useState(0);
  const [scanning, setScanning] = useState(enabled);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setScanning(true);
    setFailed(false);
    api("rekordbox-exports")
      .then((exports) => { if (active) setFound(exports); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setScanning(false); });
    return () => { active = false; };
  }, [enabled, scan]);
  return { found, scanning, failed, scanAgain: () => setScan((value) => value + 1) };
}

import { SignInCard } from "./account";
export function LibrarySetup() {
  const { readOnly, library, change, job, setModal, finishRestore, controlImport } = useApp();
  const [sources, setSources] = useState({});
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const working = useRef(false);
  const blocked = readOnly || !!status || job.busy || job.paused;
  const { found, scanning, failed, scanAgain } = useRekordboxExports();
  const selected = Object.values(sources).filter(Boolean);

  // Offer the newest Rekordbox collection export found in the usual folders.
  useEffect(() => {
    if (!found.length) return;
    setSources((current) =>
      current.xml === undefined ? { ...current, xml: found[0] } : current,
    );
  }, [found]);

  function setSource(role, value) {
    setSources((current) => ({ ...current, [role]: value }));
    setError("");
  }

  async function act(message, work) {
    if (blocked || working.current) return;
    working.current = true;
    setStatus(message);
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(failure.message);
    } finally {
      working.current = false;
      setStatus("");
    }
  }

  function review() {
    return act("Reading sources…", async () => {
      const tokens = [];
      for (const { files, role } of selected) {
        for (const file of files || []) {
          const query = new URLSearchParams({ name: file.name, role });
          tokens.push((await api("upload?" + query, file)).token);
        }
      }
      const review = await api("review", {
        tokens,
        sources: selected.flatMap(({ token }) => (token ? [token] : [])),
      });
      setModal({ type: "import", setup: true, review });
    });
  }

  async function restore(file) {
    return act("Restoring your library…", async () => {
      if (!file) {
        const { source } = await api("pick", { mode: "library-backup" });
        if (!source) return;
        const result = await api("library-restore?" + new URLSearchParams({ source: source.token }));
        await finishRestore(result);
      } else {
        await finishRestore(await api("library-restore", file));
      }
    });
  }

  return (
    <main className="library-setup" aria-labelledby="setup-title">
      <div className="library-setup-content">
        <div className="library-setup-brand">
          <i className="brand-mark" role="img" aria-label="Srāva" />
        </div>
        <h1 id="setup-title">Set up your library</h1>
        {readOnly && <SignInCard />}
        <p className="library-setup-intro">
          Add music, a Rekordbox collection, or both.
        </p>
        <div className="library-setup-sources">
          {choices.map(
            ({
              role,
              mode,
              title,
              hint,
              button,
              browserButton,
              icon: Icon,
              accept,
            }) => {
              const source = sources[role];
              const fromScan = found.some((result) => result.token === source?.token);
              return (
                <section
                  key={role}
                  className="library-setup-source"
                  aria-labelledby={mode}
                >
                  <Icon size={19} aria-hidden="true" />
                  <div className="library-setup-source-copy">
                    <h2 id={mode}>{title}</h2>
                    <p>{source?.name || hint}</p>
                    {role === "xml" && !source && (
                      <p className="library-setup-found" aria-live="polite">
                        {scanning ? "Looking for Rekordbox exports…"
                          : failed ? "Srāva could not finish the scan."
                          : "No Rekordbox XML exports found."}
                      </p>
                    )}
                    {role === "xml" && source?.folder && (
                      <p className="library-setup-found">
                        Found in {source.folder} · exported{" "}
                        {exportedAt(source.modified)}
                        {source.tracks != null &&
                          " · " + source.tracks.toLocaleString() + " tracks"}
                      </p>
                    )}
                    {role === "xml" && found.length > 0 && (found.length > 1 || !fromScan) && (
                      <SelectMenu
                        className="library-setup-exports"
                        aria-label="Rekordbox export"
                        disabled={blocked}
                        value={fromScan ? source.token : ""}
                        onValueChange={(value) =>
                          setSource(
                            role,
                            found.find((x) => x.token === value) ||
                              null,
                          )
                        }
                      >
                        {!fromScan && (
                          <option value="">Other file</option>
                        )}
                        {found.map((x) => (
                          <option key={x.token} value={x.token}>
                            {x.name} · {x.folder} · {exportedAt(x.modified)}
                          </option>
                        ))}
                      </SelectMenu>
                    )}
                  </div>
                  <div className="library-setup-source-actions">
                    {library.picker ? (
                      <Button
                        disabled={blocked}
                        onClick={() =>
                          act("Waiting for your selection…", async () => {
                            const { source } = await api("pick", { mode });
                            if (source) setSource(role, source);
                          })
                        }
                      >
                        {button}
                      </Button>
                    ) : (
                      <label className="library-setup-file btn">
                        {browserButton}
                        <input
                          type="file"
                          accept={accept}
                          multiple={role === "music"}
                          disabled={blocked}
                          aria-label={browserButton}
                          onChange={(event) => {
                            const files = [...event.target.files];
                            if (files.length)
                              setSource(role, {
                                role,
                                files,
                                name:
                                  files.length === 1
                                    ? files[0].name
                                    : files.length + " music files",
                              });
                            event.target.value = "";
                          }}
                        />
                      </label>
                    )}
                    {source && (
                      <Button
                        icon={X}
                        label={"Remove " + title + " selection"}
                        disabled={blocked}
                        onClick={() => setSource(role, null)}
                      />
                    )}
                    {role === "xml" && !source && !scanning && (
                      <Button disabled={blocked} onClick={scanAgain}>Scan again</Button>
                    )}
                  </div>
                </section>
              );
            },
          )}
        </div>
        {error && (
          <p role="alert" className="library-setup-error">
            {error}
          </p>
        )}
        {(status || job.busy) && (
          <div role="status" className="library-setup-progress">
            {status ||
              (job.reconnecting ? "Reconnecting to Srāva…" : job.total
                ? `Analyzing tracks (${job.done}/${job.total})`
                : "Starting import…")}
            {job.busy && job.total > 0 && (
              <progress aria-label="Import progress" max={job.total} value={job.done} />
            )}
          </div>
        )}
        {job.paused && (
          <div className="library-setup-actions">
            <p>Import interrupted. Srāva checked {job.done} of {job.total} tracks.</p>
            <Button onClick={() => controlImport("discard")}>Keep imported tracks only</Button>
            <Button className="primary" onClick={() => controlImport("resume")}>Resume import</Button>
          </div>
        )}
        <div className="library-setup-actions">
          {library.picker ? (
            <Button icon={Upload} disabled={blocked} onClick={() => restore()}>
              Restore library backup
            </Button>
          ) : (
            <label className="library-setup-file btn">
              Restore library backup
              <input type="file" accept=".svara" disabled={blocked}
                aria-label="Restore library backup"
                onChange={(event) => {
                  const [file] = event.target.files;
                  event.target.value = "";
                  if (file) void restore(file);
                }} />
            </label>
          )}
          <Button
            disabled={blocked}
            onClick={() =>
              act("Opening library…", () =>
                change({ action: "complete-setup" }),
              )
            }
          >
            {job.setup && !job.busy ? "Open library" : "Skip for now"}
          </Button>
          <Button
            className="primary"
            disabled={blocked || !selected.length}
            onClick={review}
          >
            Review import <ArrowRight size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </main>
  );
}
