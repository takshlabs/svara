import { SelectMenu } from "./select-menu";
import { SettingsDialog } from "./settings";
import { Preview } from "./preview";
import { useRef, useState } from "react";
import {
  FileMusic,
  Music2,
  Upload,
  FileAudio,
  Pencil,
  Trash2,
  ListPlus,
  Download,
  GitFork,
  ShoppingBasket,
  ChevronRight,
  ArrowRight,
} from "lucide-react";
import { ListMusic, Waypoints, FolderOpen, Plus, Heart, Check, Search, X } from "./brand/icons";
import { useApp, Button, Modal, Track, api } from "./common";
import { addToFlow, chain, withFlow } from "./flow.mjs";
import { exportedAt, useRekordboxExports } from "./library-setup";
import { keys, note, arrange } from "./music.mjs";
import { matchesText, searchTerms, searchText } from "./track-search.mjs";
const closeLabel = "Cancel";
function Queue() {
  const { rows, tracks, selected, position } = useApp();
  const [limit, setLimit] = useState(50);
  const order = rows.length ? rows : tracks;
  const start = position(order) + 1;
  const next = order.slice(start, start + limit);
  return (
    <Modal title="Queue">
      {selected && (
        <div className="queue-current">
          <small>Current track</small>
          <div><Track t={selected} /></div>
        </div>
      )}
      {next.length ? (
        <ol className="queue-list review">
          {next.map((track, index) => (
            <li key={start + index}><Track t={track} /></li>
          ))}
        </ol>
      ) : <p>No tracks in the queue.</p>}
      {start + next.length < order.length && (
        <Button onClick={() => setLimit(limit + 50)}>Show more tracks</Button>
      )}
    </Modal>
  );
}

function Actions({ children }) {
  const { setModal } = useApp();
  return (
    <div className="actions">
      <button type="button" onClick={() => setModal(null)}>
        Cancel
      </button>
      {children}
    </div>
  );
}
function Submit({ children, disabled }) {
  return (
    <Actions>
      <button className="btn primary" disabled={disabled}>{children}</button>
    </Actions>
  );
}
function Import() {
  const { library, modal, setModal, review, reviewRekordbox, upload, startJob, go, busy } = useApp();
  const ref = useRef();
  const xmlInput = useRef();
  const submitting = useRef(false);
  const r = modal.review;
  const [skip, setSkip] = useState(new Set()),
    [omit, setOmit] = useState(new Set());
  const [starting, setStarting] = useState(false);
  const [reviewPage, setReviewPage] = useState(0);
  const [importError, setImportError] = useState("");
  const { found: exportsFound, scanning, failed, scanAgain } = useRekordboxExports(!r);
  const selectFiles = (event, role) => {
    const files = [...event.target.files];
    event.target.value = "";
    void upload(files, role);
  };
  const flip = (value, update, i) => {
    const next = new Set(value);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    update(next);
  };
  if (r) {
    const pageSize = 100;
    const from = reviewPage * pageSize;
    const reviewRows = r.lists.length + r.entries.length;
    const selection = r.entries.flatMap((t, i) =>
      t.missing || skip.has(i) ? [] : [i],
    );
    async function confirmImport() {
      if (submitting.current) return;
      submitting.current = true;
      setStarting(true);
      setImportError("");
      try {
        await startJob({
          token: r.token,
          setup: modal.setup,
          selection,
          playlists: r.lists.flatMap((_, i) => (omit.has(i) ? [] : [i])),
        });
      } catch (error) {
        setImportError(error.message || "Could not start the import. Try again.");
      } finally {
        submitting.current = false;
        setStarting(false);
      }
    }
    return (
      <Modal title="Review import" wide>
        <p>
          {r.entries.filter((t) => !t.old && !t.missing).length} new ·{" "}
          {r.entries.filter((t) => t.old).length} in library ·{" "}
          {r.entries.filter((t) => t.missing).length} missing
        </p>
        {r.relinked > 0 && (
          <p>{r.relinked} Rekordbox paths linked by file name and size.</p>
        )}
        <div className="review">
          {r.errors.map((msg, i) => (
            <p key={i}>{msg}</p>
          ))}
          {!reviewRows && !r.errors.length && <p>No supported audio files were found.</p>}
          {r.lists.slice(from, from + pageSize).map((name, index) => {
            const i = from + index;
            return (
            <label key={"p" + i}>
              <input
                type="checkbox"
                checked={!omit.has(i)}
                onChange={() => flip(omit, setOmit, i)}
              />
              Playlist · {name}
            </label>
            );
          })}
          {r.entries.slice(Math.max(0, from - r.lists.length), Math.max(0, from + pageSize - r.lists.length)).map((t, index) => {
            const i = Math.max(0, from - r.lists.length) + index;
            return (
            <label key={i}>
              <input
                type="checkbox"
                disabled={t.missing}
                checked={!t.missing && !skip.has(i)}
                onChange={() => flip(skip, setSkip, i)}
              />
              <div>
                {t.name}
                {t.missing ? " · Missing" : t.old ? " · Already imported" : ""}
                <small>{t.path}</small>
              </div>
            </label>
            );
          })}
        </div>
        {reviewRows > pageSize && (
          <div className="actions">
            <Button disabled={reviewPage === 0 || starting} onClick={() => setReviewPage(reviewPage - 1)}>Previous</Button>
            <span role="status">{from + 1}–{Math.min(from + pageSize, reviewRows)} of {reviewRows}</span>
            <Button disabled={from + pageSize >= reviewRows || starting} onClick={() => setReviewPage(reviewPage + 1)}>Next</Button>
          </div>
        )}
        <p>
          Check the paths before import. Srāva keeps manual edits when it
          imports Rekordbox cues and beat grids.
        </p>
        {importError && <p role="alert">{importError}</p>}
        <Actions>
          <Button
            className="primary"
            disabled={!selection.length || starting}
            onClick={confirmImport}
          >
            {starting ? "Starting import…" : `Import ${selection.length} ${selection.length === 1 ? "track" : "tracks"}`}
          </Button>
        </Actions>
      </Modal>
    );
  }
  return (
    <Modal title="Import music">
      <h3>Rekordbox</h3>
      <p>In Rekordbox, select File → Export Collection in xml format.</p>
      <Button
        icon={ListMusic}
        disabled={!!busy}
        onClick={() => library.picker ? review("rekordbox-xml") : xmlInput.current.click()}
      >
        Import Rekordbox XML
      </Button>
      <input
        hidden
        ref={xmlInput}
        type="file"
        accept=".xml"
        onChange={(event) => selectFiles(event, "xml")}
      />
      {library.collection && (
        <Button
          icon={FolderOpen}
          onClick={() => {
            setModal(null);
            go("collection");
          }}
        >
          Browse linked sources
        </Button>
      )}
      {!!exportsFound.length && (
        <>
          <p>Rekordbox exports on this computer.</p>
          <div className="choices">
            {exportsFound.slice(0, 3).map((x) => (
              <Button
                key={x.token}
                icon={FileMusic}
                disabled={!!busy}
                title={x.folder + " · " + exportedAt(x.modified)}
                onClick={() => reviewRekordbox(x.token)}
              >
                {x.name} · {exportedAt(x.modified)}
              </Button>
            ))}
          </div>
        </>
      )}
      {!exportsFound.length && (
        <p aria-live="polite">
          {scanning ? "Looking for Rekordbox exports…"
            : failed ? "Srāva could not finish the scan."
            : "No Rekordbox XML exports found."}
          {!scanning && <> <button type="button" onClick={scanAgain}>Scan again</button></>}
        </p>
      )}
      {library.picker && (
        <>
          <p>Link files in their current location.</p>
          <div className="choices">
            <Button icon={FileAudio} disabled={!!busy} onClick={() => review("files")}>
              Choose files
            </Button>
            <Button icon={FolderOpen} disabled={!!busy} onClick={() => review("folder")}>
              Choose folder
            </Button>
          </div>
        </>
      )}
      {modal.error && <p role="alert">{modal.error}</p>}
      {busy && <p role="status">{busy}</p>}
      <button className="drop" disabled={!!busy} onClick={() => ref.current.click()}>
        <Upload />
        <strong>Drop files here or browse</strong>
        <small>Save a local copy.</small>
      </button>
      <input
        hidden
        ref={ref}
        type="file"
        multiple
        onChange={selectFiles}
      />
      <details className="guide">
        <summary>Supported formats</summary>
        <p>MP3, FLAC, WAV, AIFF, M4A, Ogg, AAC</p>
        <p>
          Rekordbox, VirtualDJ or Apple Music XML, Traktor NML, Serato .crate,
          M3U and M3U8.
        </p>
      </details>
      <p>For relative paths, select the original playlist file.</p>
    </Modal>
  );
}
function AddDestination({ ids }) {
  const { library, saveList, notify, setModal } = useApp();
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const terms = searchTerms(search);
  const all = library.lists.flatMap((list) =>
    list.chapters.map((chapter, i) => ({ list, chapter, i })),
  );
  const candidates = all.filter(({ list, chapter }) =>
    matchesText(
      searchText(
        [
          list.name,
          chapter.name,
          list.kind === "set" ? "DJ set" : "playlist",
          list.origin,
        ].join(" "),
      ),
      terms,
    ),
  );
  async function choose(list, i) {
    setPending(true);
    try {
      if (list.flow) {
        await saveList(withFlow(list, addToFlow(list.flow, ids)));
        notify("Added to " + list.name);
        setModal(null);
        return;
      }
      const chapters = list.chapters.map((ch) => ({
        ...ch,
        ids: ch.ids.filter((id) => !ids.includes(id)),
      }));
      chapters[i].ids.push(...(list.canvas ? new Set(ids) : ids));
      await saveList({ ...list, chapters });
      notify("Added to " + list.name);
      setModal(null);
    } catch (error) {
      notify(error.message);
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal title="Add tracks to">
      <div className="pick-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          autoFocus
          aria-label="Find a set, playlist or chapter"
          placeholder="Set, playlist or chapter…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <Button
            icon={X}
            size={14}
            label="Clear destination search"
            onClick={() => setSearch("")}
          />
        )}
      </div>
      <p className="pick-status" role="status">
        {candidates.length}{" "}
        {candidates.length === 1 ? "destination" : "destinations"}
      </p>
      <div className="review">
        {candidates.map(({ list, chapter, i }) => (
          <Button
            key={list.id + ":" + i}
            icon={Plus}
            className="menu"
            disabled={pending}
            onClick={() => choose(list, i)}
          >
            {list.name}
            {list.kind === "set" ? " · " + chapter.name : ""}
          </Button>
        ))}
        {!candidates.length && (
          <p>
            {all.length
              ? "No destinations match this search."
              : "Create a playlist or DJ set to add these tracks."}
          </p>
        )}
      </div>
      <div className="choices">
        {["playlist", "set"].map((kind) => (
          <Button
            icon={Plus}
            key={kind}
            disabled={pending}
            onClick={() => setModal({ type: "create", kind, ids })}
          >
            New {kind === "set" ? "DJ set" : kind}
          </Button>
        ))}
      </div>
    </Modal>
  );
}

export function Dialogs() {
  const {
    modal: m,
    setModal,
    tracks,
    library,
    edit,
    select,
    change,
    saveList,
    go,
    notify,
    filters,
    setFilters,
    doExport,
    byId,
    rows,
    setOrder,
    openGraph,
    basketIds,
    addToBasket,
    removeFromBasket,
  } = useApp();
  const running = useRef(null);
  const [pending, setPending] = useState(null);
  const [failure, setFailure] = useState(null);
  if (!m) return null;
  const { type, t, list, ids, ci } = m;
  const close = () => setModal((current) => current === m ? null : current);
  const error = failure?.modal === m ? failure.message : "";
  const busy = pending === m;
  async function run(action) {
    if (running.current) return;
    running.current = m;
    setPending(m);
    setFailure(null);
    try {
      await action();
      close();
    } catch (failure) {
      setFailure({ modal: m, message: failure.message });
    } finally {
      running.current = null;
      setPending(null);
    }
  }
  const submit = (fn) => async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    await run(() => fn(data));
  };
  switch (type) {
    case "queue":
      return <Queue />;
    case "preview":
      return <Preview a={m.a} b={m.b} />;
    case "import":
      return <Import key={m.review?.token} />;
    case "report":
      return (
        <Modal title={m.title}>
          <div className="review path">
            {m.msg.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </div>
          <Button className="primary" onClick={close}>
            Done
          </Button>
        </Modal>
      );
    case "confirm":
      return (
        <Modal title={m.title} error={error}>
          <p>{m.msg}</p>
          <Actions>
            <Button
              className="primary"
              disabled={busy}
              onClick={() => run(m.run)}
            >
              Confirm
            </Button>
          </Actions>
        </Modal>
      );
    case "settings":
      return <SettingsDialog />;
    case "actions":
      return (
        <Modal title="Track actions">
          <div className="mini">
            <Track t={t} />
          </div>
          {[
            ["Edit track", Pencil, () => setModal({ type: "edit", t })],
            [
              "Add to playlist or DJ set",
              ListPlus,
              () => setModal({ type: "add", ids: [t.id] }),
            ],
            [
              basketIds.has(t.id) ? "Remove from basket" : "Add to basket",
              ShoppingBasket,
              () => {
                (basketIds.has(t.id) ? removeFromBasket : addToBasket)([t.id]);
                close();
              },
            ],
            [
              "Show track graph",
              GitFork,
              () => {
                openGraph(t);
                close();
              },
            ],
            [
              "Export track",
              Download,
              () => setModal({ type: "export", ids: [t.id], name: t.title }),
            ],
            [
              "Remove from library",
              Trash2,
              () => setModal({ type: "remove", ids: [t.id] }),
            ],
          ].map(([s, I, fn]) => (
            <Button icon={I} key={s} className="menu" onClick={fn}>
              {s}
            </Button>
          ))}
        </Modal>
      );
    case "remove":
      return (
        <Modal title="Remove from library?" error={error}>
          <p>
            This removes {ids.length} {ids.length === 1 ? "track" : "tracks"} from the library and all sets.
            Audio files stay on disk.
          </p>
          <Actions>
            <Button
              className="primary"
              disabled={busy}
              onClick={() => run(() => change({ action: "remove", ids }))}
            >
              Remove
            </Button>
          </Actions>
        </Modal>
      );
    case "cue": {
      const c = m.c;
      return (
        <Modal title="Edit cue" error={error}>
          <form
            onSubmit={submit((d) => {
              const time = Number(d.time),
                end = Number(d.end),
                num = Number(d.num);
              if (d.end && end <= time)
                throw Error("The loop end must be later than the cue.");
              if (
                num >= 0 &&
                t.cues.some((item, i) => i !== m.i && item.num === num)
              )
                throw Error("That hot cue slot is already used.");
              return edit([t.id], {
                cues: t.cues.map((item, i) =>
                  i === m.i
                    ? {
                        ...c,
                        name: d.name,
                        time,
                        type: d.end ? 4 : c.type === 4 ? 0 : (c.type ?? 0),
                        num,
                        end: d.end ? end : undefined,
                        suggested: false,
                      }
                    : item,
                ),
              });
            })}
          >
            <label>
              Label
              <input name="name" defaultValue={c.name} />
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
                  defaultValue={c.time}
                />
              </label>
              <label>
                Loop end (seconds)
                <input
                  type="number"
                  min="0"
                  max={t.duration}
                  step="any"
                  name="end"
                  defaultValue={c.type === 4 ? c.end : ""}
                />
              </label>
            </div>
            <label>
              Rekordbox slot
              <SelectMenu name="num" defaultValue={c.num ?? -1}>
                <option value={-1}>Memory</option>
                {Array.from({ length: 8 }, (_, i) => (
                  <option value={i} key={i}>
                    Hot cue {String.fromCharCode(65 + i)}
                  </option>
                ))}
              </SelectMenu>
            </label>
            <Submit disabled={busy}>Save cue</Submit>
          </form>
        </Modal>
      );
    }
    case "edit":
      return (
        <Modal title="Edit track" wide error={error}>
          <form
            onSubmit={submit((d) =>
              edit([t.id], {
                ...d,
                energy: +d.energy,
                bpm: +d.bpm,
                dance: +d.dance,
                rating: +d.rating,
                tags: d.tags
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              }),
            )}
          >
            <div className="fields">
              {[
                "title",
                "artist",
                "genre",
                "mood",
                "bpm",
                "key",
                "energy",
                "dance",
                "rating",
                "album",
              ].map((k, i) => (
                <label key={k}>
                  {
                    [
                      "Title",
                      "Artist",
                      "Genre",
                      "Mood",
                      "BPM",
                      "Key",
                      "Energy",
                      "Danceability",
                      "Rating (0–5)",
                      "Album",
                    ][i]
                  }
                  {k === "key" ? (
                    <SelectMenu name="key" defaultValue={t.key}>
                      <option value="">Unknown</option>
                      {keys.map((key) => (
                        <option key={key} value={key}>
                          {key} · {note(key)}
                        </option>
                      ))}
                    </SelectMenu>
                  ) : (
                    <input
                      name={k}
                      required={["title", "energy", "dance"].includes(k)}
                      defaultValue={t[k] ?? ""}
                      {...(["bpm", "energy", "dance", "rating"].includes(k)
                        ? {
                            type: "number",
                            step: k === "bpm" ? "any" : 1,
                            min: ["energy", "dance"].includes(k) ? 1 : 0,
                            max: k === "bpm" ? 320 : k === "rating" ? 5 : 10,
                          }
                        : {})}
                    />
                  )}
                </label>
              ))}
            </div>
            <label>
              Tags (comma separated)
              <input name="tags" defaultValue={t.tags.join(", ")} />
            </label>
            <label>
              Notes
              <input name="notes" defaultValue={t.notes} />
            </label>
            {!t.demo && <small className="path">{t.path}</small>}
            <Submit disabled={busy}>Save changes</Submit>
          </form>
        </Modal>
      );
    case "create":
    case "rename":
    case "chapter": {
      const chapter = type === "chapter",
        ch = list?.chapters[ci],
        kind = m.kind || list?.kind;
      const title = chapter
        ? (ch ? "Edit" : "New") + " chapter"
        : (list ? "Edit" : "New") + (kind === "set" ? " DJ set" : " playlist");
      return (
        <Modal title={title} error={error}>
          <form
            onSubmit={submit(async (d) => {
              const name = d.name.trim();
              if (!name) throw Error("Enter a name");
              if (chapter) {
                const chapters = [...list.chapters];
                if (ch) chapters[ci] = { ...ch, name };
                else chapters.push({ name, ids: [], target: 0 });
                await saveList({ ...list, chapters });
              } else {
                const l = list
                  ? { ...list, name }
                  : {
                      id: crypto.randomUUID(),
                      ...(m.layout === "Canvas" && { canvas: true }),
                      ...(m.layout === "Flow" && {
                        flow: chain([...new Set(ids)]),
                      }),
                      kind,
                      name,
                      chapters: [
                        {
                          name: kind === "set" ? "Opening" : "Tracks",
                          ids: m.layout ? [...new Set(ids)] : ids || [],
                          target: 0,
                        },
                      ],
                    };
                await saveList(l);
                go(l.id);
              }
            })}
          >
            {type === "create" && kind === "set" && (
              <div className="set-method" role="group" aria-label="Set editor">
                {[
                  [ListMusic, "Classic", "Chapters"],
                  [Waypoints, "Canvas", "Two seed tracks"],
                  [GitFork, "Flow", "Branching options"],
                ].map(([Icon, label, hint]) => (
                  <button
                    type="button"
                    key={label}
                    aria-label={label}
                    aria-pressed={(m.layout ?? "Classic") === label}
                    onClick={() =>
                      setModal({
                        ...m,
                        layout: label === "Classic" ? undefined : label,
                      })
                    }
                  >
                    <Icon size={22} />
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </button>
                ))}
              </div>
            )}
            <label>
              Name
              <input
                autoFocus
                required
                name="name"
                maxLength={90}
                defaultValue={chapter ? ch?.name : m.name || list?.name}
              />
            </label>
            {list && (!chapter || (ch && list.chapters.length > 1)) && (
              <Button
                icon={Trash2}
                onClick={() =>
                  setModal({
                    type: "confirm",
                    title: "Delete " + (chapter ? "chapter" : "list") + "?",
                    msg: "Tracks stay in the library.",
                    run: () =>
                      chapter
                        ? saveList({
                            ...list,
                            chapters: list.chapters.filter((_, i) => i !== ci),
                          })
                        : change({ action: "delete", id: list.id }),
                  })
                }
              >
                Delete
              </Button>
            )}
            <Submit disabled={busy}>{list ? "Save" : "Create"}</Submit>
          </form>
        </Modal>
      );
    }
    case "add":
      return <AddDestination ids={ids} />;
    case "filters":
      return (
        <Modal title="Filter tracks" error={error}>
          <form
            onSubmit={submit((d) =>
              setFilters(
                Object.fromEntries(Object.entries(d).filter(([, v]) => v)),
              ),
            )}
          >
            <div className="fields">
              {[
                "minBpm",
                "maxBpm",
                "minEnergy",
                "maxEnergy",
                "minDance",
                "rating",
              ].map((k, i) => (
                <label key={k}>
                  {
                    [
                      "Min BPM",
                      "Max BPM",
                      "Min energy",
                      "Max energy",
                      "Min danceability",
                      "Min rating",
                    ][i]
                  }
                  <input
                    name={k}
                    type="number"
                    min={0}
                    max={i < 2 ? 320 : i === 5 ? 5 : 10}
                    step="any"
                    defaultValue={filters[k]}
                  />
                </label>
              ))}
              {["key", "genre", "mood", "tag", "folder", "bpmSource"].map(
                (k) => (
                  <label key={k}>
                    {k === "bpmSource"
                      ? "Tempo source"
                      : k[0].toUpperCase() + k.slice(1)}
                    <SelectMenu name={k} defaultValue={filters[k]}>
                      <option value="">Any</option>
                      {(k === "key"
                        ? keys
                        : [
                            ...new Set(
                              tracks.flatMap((t) =>
                                k === "tag"
                                  ? [...t.tags, ...(t.ml?.tags || [])]
                                  : t[k] || [],
                              ),
                            ),
                          ].sort()
                      ).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </SelectMenu>
                  </label>
                ),
              )}
            </div>
            <label className="check">
              <input
                type="checkbox"
                name="compatible"
                defaultChecked={!!filters.compatible}
              />
              Include compatible keys
            </label>
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  setFilters({});
                  close();
                }}
              >
                Clear filters
              </button>
              <button className="btn primary">Apply filters</button>
            </div>
          </form>
        </Modal>
      );
    case "sort":
      return (
        <Modal title="Smart sort">
          {list && <p>Sort each chapter separately.</p>}
          {Object.entries({
            smooth: "Smooth transitions",
            arc: "Rise, peak and release",
            rise: "Build energy with harmonic mixing",
            energy: "Energy · low to high",
            bpm: "Tempo · slow to fast",
            dance: "Danceability · low to high",
            mood: "Mood · alphabetical",
          }).map(([k, v]) => (
            <Button
              key={k}
              className="menu"
              icon={ArrowRight}
              disabled={
                rows.length > 1500 && ["smooth", "arc", "rise"].includes(k)
              }
              onClick={async () => {
                if (list)
                  await saveList({
                    ...list,
                    chapters: list.chapters.map((c) => ({
                      ...c,
                      ids: arrange(
                        c.ids.map((id) => byId.get(id)).filter(Boolean),
                        k,
                      ).map((t) => t.id),
                    })),
                  });
                else setOrder(arrange(rows, k).map((t) => t.id));
                close();
              }}
            >
              {v}
            </Button>
          ))}
          {rows.length > 1500 && (
            <p>Filter to 1,500 tracks or fewer to compare transitions.</p>
          )}
        </Modal>
      );
    case "export":
      return (
        <Modal title="Export tracks" error={error}>
          <p>
            {m.name} · {ids.length} tracks in playback order
          </p>
          {ids.some((id) => byId.get(id)?.demo) && (
            <p>
              Playlist export saves sample tracks as WAV files in the app
              folder.
            </p>
          )}
          {Object.entries({
            xml:
              m.listId && list?.kind === "set"
                ? "Rekordbox XML · Chapter playlists"
                : "Rekordbox XML · Grids and cues",
            m3u8: "M3U8 · Ordered playlist",
            csv: "CSV · Track metadata",
          }).map(([type, label]) => (
            <Button
              key={type}
              className="menu"
              icon={Download}
              disabled={busy}
              onClick={() => run(() => doExport(ids, m.name, type, m.listId))}
            >
              {label}
            </Button>
          ))}
        </Modal>
      );
  }
}
