import { useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  FileMusic,
  RefreshCw,
} from "lucide-react";
import { Disc3, Folder, FolderOpen, ListMusic, Search } from "./brand/icons";
import { Button, useApp } from "./common";

function PlaylistButton({ list, active }) {
  const { go } = useApp();
  return (
    <button
      aria-current={active ? "page" : undefined}
      className={active ? "active" : ""}
      data-list-id={list.id}
      title={[...(list.folders || []), list.name].join(" / ")}
      onClick={() => go(list.id)}
    >
      <ListMusic size={15} />
      <span>{list.name}</span>
      <small>{list.chapters[0].ids.length}</small>
    </button>
  );
}

export function PlaylistTree({ lists, active }) {
  const root = useMemo(() => {
    const tree = { lists: [], children: new Map() };
    for (const list of lists) {
      let node = tree;
      for (const folder of list.folders || []) {
        if (!node.children.has(folder))
          node.children.set(folder, { lists: [], children: new Map() });
        node = node.children.get(folder);
      }
      node.lists.push(list);
    }
    return tree;
  }, [lists]);
  if (!lists.length) return null;
  function branch(node) {
    return (
      <>
        {[...node.children].map(([name, child]) => (
          <details className="sidebar-folder" key={name}>
            <summary title={name}>
              <ChevronRight size={12} />
              <Folder size={15} />
              <span>{name}</span>
            </summary>
            <div>{branch(child)}</div>
          </details>
        ))}
        {node.lists.map((list) => (
          <PlaylistButton
            key={list.id}
            list={list}
            active={list.id === active}
          />
        ))}
      </>
    );
  }
  return (
    <div className="navgroup rekordbox-nav">
      <h4>Rekordbox</h4>
      {branch(root)}
    </div>
  );
}

export function Collection({ search = "" }) {
  const {
    library, refresh, job, focusFolder, setModal, setSearch, rekordbox, change: changeLibrary,
    setSourceSync, reviewSource, reviewRekordbox, review, busy,
  } = useApp();
  const [showAll, setShowAll] = useState(false);
  const [change, setChange] = useState(null);
  async function toggleSync(id, enabled) {
    setChange({ id, enabled });
    try {
      await setSourceSync(id, enabled);
    } finally {
      setChange(null);
    }
  }
  const c = library.collection;
  const sources = library.sourceSync ?? { folders: [] };
  const locked = job.busy || job.paused || !!busy;
  const folders = useMemo(() => {
    const counts = new Map();
    for (const { folder } of library.tracks) {
      if (folder) counts.set(folder, (counts.get(folder) || 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [library.tracks]);
  const filter = search.trim().toLowerCase();
  const visibleFolders = filter
    ? folders.filter(([name]) => name.toLowerCase().includes(filter))
    : showAll ? folders : folders.slice(0, 8);
  const errors = [...(c?.issues || []), ...(c?.errors || []), ...(c?.warnings || [])];
  const status = rekordbox?.missing ? "Export missing"
    : rekordbox?.changed ? "Update ready" : rekordbox ? "Up to date" : "No export linked";
  const checked = (value) => value && new Date(value).toLocaleString(undefined, {
    dateStyle: "medium", timeStyle: "short",
  });

  return (
    <div className="scroll content source-view">
      <section className="source-console" aria-label="Source activity">
        <div>
          <h2>Import and sync</h2>
          <p>Srāva reads source folders and exports without changing them.</p>
          <p role="status">
            {job.paused ? "Import paused"
              : job.busy ? (job.total ? `Importing ${job.done} of ${job.total}` : "Checking sources…")
              : sources.checked ? "Last automatic check " + checked(sources.checked)
              : "Automatic sync only runs for sources you enable."}
          </p>
          {sources.error && <p className="source-warning">{sources.error}</p>}
          {!!sources.offline?.length && <p className="source-warning">{sources.offline.length} {sources.offline.length === 1 ? "track" : "tracks"} offline. Track edits and set positions are kept.</p>}
          {!!sources.waiting && <p>{sources.waiting} files are still changing. Srāva will check again.</p>}
        </div>
        <Button icon={FolderOpen} disabled={locked} onClick={() => setModal({ type: "import" })}>
          Import music
        </Button>
      </section>

      <div className="source-summary has-snapshot source-modules">
        <section className="source-card" aria-label="Local music folders">
          <div className="source-head">
            <div className="source-icon"><Folder size={20} /></div>
            <div><h2>Local music</h2><small>{sources.folders.length} linked {sources.folders.length === 1 ? "folder" : "folders"}</small></div>
          </div>
          {sources.folders.length ? (
            <ul className="linked-sources">
              {sources.folders.map(({ id, path, auto, checked: last }) => (
                <li key={id}>
                  <div className="linked-source-name">
                    <strong>{path.split(/[\\/]/).filter(Boolean).at(-1) || path}</strong>
                    <details className="source-location">
                      <summary>Folder location</summary>
                      <p className="path" title={path}>{path}</p>
                    </details>
                    {last && <small>Last imported {checked(last)}</small>}
                  </div>
                  <div className="linked-source-actions">
                    <label><input type="checkbox" checked={change?.id === id ? change.enabled : auto} disabled={!!change}
                      aria-label={"Auto-import new tracks from " + (path.split(/[\\/]/).filter(Boolean).at(-1) || path)}
                      onChange={(event) => toggleSync(id, event.target.checked)} />
                      Auto-import
                    </label>
                    <Button icon={RefreshCw} disabled={locked} onClick={() => reviewSource(id)}>Review folder</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p>Import a folder to keep it linked. Use Auto-import to add new files while Srāva is open.</p>}
          {!!c?.root && <Button icon={RefreshCw} disabled={locked} onClick={refresh}>Rescan linked collection</Button>}
        </section>

        <section className="source-card" aria-label="Rekordbox export">
          <div className="source-head">
            <div className="source-icon"><Disc3 size={20} /></div>
            <div><h2>Rekordbox</h2><small>{status}</small></div>
          </div>
          {rekordbox ? <>
            <p className="path" title={rekordbox.path}>{rekordbox.name}</p>
            <p>Export Collection in xml format in Rekordbox. Save over the linked file to send an update to Srāva.</p>
            <div className="linked-source-actions">
              <label><input type="checkbox" checked={change?.id === "rekordbox" ? change.enabled : sources.autoXml} disabled={!!change}
                onChange={(event) => toggleSync("rekordbox", event.target.checked)} />
                Apply export updates automatically
              </label>
              <Button icon={FileMusic} disabled={locked || rekordbox.missing} onClick={() => reviewRekordbox()}>
                Review export
              </Button>
              {rekordbox.changed && <Button disabled={locked} onClick={() =>
                changeLibrary({ action: "dismiss-rekordbox" })}>Ignore this export update</Button>}
            </div>
          </> : c?.xml ? <>
            <p className="path">{c.xml.split(/[\\/]/).at(-1)}</p>
            <p>Import this XML again to link it for update checks.</p>
          </> : <>
            <p>Link an XML export to check for updates.</p>
            <Button icon={FileMusic} disabled={locked} onClick={() => library.picker
              ? review("rekordbox-xml") : setModal({ type: "import" })}>
              Link Rekordbox export
            </Button>
          </>}
          {!!c?.xml && <details className="guide">
            <summary><ChevronRight size={14} /> Collection details</summary>
            <dl className="audit">
              <dt>Audio files</dt><dd>{c.total}</dd>
              <dt>Matched tracks</dt><dd>{c.matched}</dd>
              <dt>Playlists</dt><dd>{c.lists}</dd>
              <dt>Relinked paths</dt><dd>{c.relinked}</dd>
              <dt>Relinked records with different cues</dt><dd>{c.aliasCueDifferences}</dd>
              <dt>External tracks</dt><dd>{c.external}</dd>
              <dt>Missing paths</dt><dd>{c.missing?.length ?? 0}</dd>
            </dl>
          </details>}
        </section>
      </div>
      {!!errors.length && <details className="source-card guide">
        <summary><ChevronRight size={14} /> Import notices ({errors.length})</summary>
        {errors.map((error, index) => <p className="path" key={index}>{error}</p>)}
      </details>}
      {!!folders.length && <section className="source-folders">
        <header>
          <h3>
            Browse folders <small>({folders.length.toLocaleString()})</small>
          </h3>
          <div className="source-folder-controls">
            <label className="source-filter">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label="Filter folders"
                placeholder="Filter folders"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            {folders.length > 8 && !filter && (
              <button
                className="source-folder-toggle"
                type="button"
                aria-expanded={showAll}
                aria-controls="source-folder-grid"
                onClick={() => setShowAll(!showAll)}
              >
                {showAll
                  ? "Show fewer folders"
                  : `View all ${folders.length} folders`}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </header>
        {!visibleFolders.length && filter && (
          <p role="status">No folders match this search.</p>
        )}
        <div className="source-folder-grid" id="source-folder-grid">
          {visibleFolders.map(([folder, count]) => (
            <button
              className="source-folder"
              key={folder}
              title={folder === "." ? "Top level" : folder}
              onClick={() => focusFolder(folder)}
            >
              <Folder size={16} />
              <span>{folder === "." ? "Top level" : folder}</span>
              <small>{count.toLocaleString()}</small>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      </section>}
    </div>
  );
}
