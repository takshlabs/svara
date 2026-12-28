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
  const { library, refresh, job, focusFolder, setModal, setSearch, theme } = useApp();
  const [showAll, setShowAll] = useState(false);
  const c = library.collection;
  const folders = useMemo(() => {
    const counts = new Map();
    for (const { folder } of library.tracks) {
      if (folder) counts.set(folder, (counts.get(folder) || 0) + 1);
    }
    return [...counts].sort(([a], [b]) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
  }, [library.tracks]);
  const filter = search.trim().toLowerCase();
  const visibleFolders = filter
    ? folders.filter(([name]) => name.toLowerCase().includes(filter))
    : showAll
      ? folders
      : folders.slice(0, 8);
  if (!c)
    return (
      <div className="scroll content source-view">
        <div className="source-card">
          <FolderOpen size={22} />
          <h2>Local music</h2>

          <Button
            icon={FolderOpen}
            onClick={() => setModal({ type: "import" })}
          >
            Import Music
          </Button>
        </div>
        <div className="source-tools-grid">
        </div>
      </div>
    );
  const updated = new Date(c.date).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const errors = [
    ...(c.issues || []),
    ...(c.errors || []),
    ...(c.warnings || []),
  ];
  const matchRate = c.total > 0 ? c.matched / c.total : 0;
  const matchPercent = matchRate.toLocaleString(undefined, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return (
    <div className="scroll content source-view">
      <div className={"source-summary" + (c.xml ? " has-snapshot" : "")}>
        <section className="source-card">
          <div className="source-head">
            <div className="source-icon">
              <Disc3 size={22} />
            </div>
            <div>
              <h2>{c.root.split(/[\\/]/).filter(Boolean).at(-1)}</h2>
              <small>Last checked {updated}</small>
            </div>
            {!theme.linear && <Button
              icon={RefreshCw}
              disabled={job.busy || job.paused}
              onClick={refresh}
            >
              {job.refresh && job.busy ? "Checking…" : "Rescan folder"}
            </Button>}
          </div>
          <p className="path">{c.root}</p>
          <div className="source-stats">
            <div>
              <strong>{c.total.toLocaleString()}</strong>
              <span>Audio files</span>
            </div>
            <div>
              <strong>{c.matched.toLocaleString()}</strong>
              <span>Rekordbox matches</span>
            </div>
            <div>
              <strong>{c.lists}</strong>
              <span>Playlists</span>
            </div>
          </div>
          {c.xml && (
            <div className="source-health">
              <span id="source-match-rate">
                {c.matched.toLocaleString()} / {c.total.toLocaleString()}{" "}
                matched · {matchPercent}
              </span>
              <meter
                min="0"
                max={Math.max(1, c.total)}
                value={c.matched}
                aria-labelledby="source-match-rate"
              />
            </div>
          )}
        </section>
        {c.xml && (
          <section className="source-card">
            <div className="source-head">
              <div className="source-icon">
                <FileMusic size={22} />
              </div>
              <div>
                <h2>Rekordbox snapshot</h2>
                <small>{c.xml.split(/[\\/]/).at(-1)}</small>
              </div>
            </div>
            <dl className="audit">
              <dt>Paths linked by filename and size</dt>
              <dd>{c.relinked}</dd>
              <dt>Relinked records with different cues</dt>
              <dd>{c.aliasCueDifferences}</dd>
              <dt>Records outside this folder</dt>
              <dd>{c.external}</dd>
              <dt>Missing paths in this folder</dt>
              <dd>{c.issues?.length ?? 0}</dd>
            </dl>
            {!!c.aliasCueDifferences && (
              <p>
                When two records refer to one file, Srāva uses the cues from the
                current path. The XML snapshot keeps both records.
              </p>
            )}
            <details className="guide">
              <summary>
                <ChevronRight size={14} /> Update the snapshot
              </summary>
              <p>
                In Rekordbox, select{" "}
                <b>File → Export Collection in xml format</b>. Save over the
                snapshot at the path below. Then select <b>Rescan folder</b>{" "}
                above.
              </p>
              <p className="path">{c.xml}</p>
            </details>
            {!!errors.length && (
              <details className="guide">
                <summary>
                  <ChevronRight size={14} /> Review {errors.length} import
                  notices
                </summary>
                {errors.map((error, i) => (
                  <p className="path" key={i}>
                    {error}
                  </p>
                ))}
              </details>
            )}
            {!!c.missing?.length && (
              <p>
                {c.missing.length} existing tracks need a valid file location.
              </p>
            )}
          </section>
        )}
      </div>
      <section className="source-folders">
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
      </section>
    </div>
  );
}
