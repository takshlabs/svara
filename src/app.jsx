import { AnimatePresence } from "motion/react";
import {
  useLayoutEffect,
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from "react";
import { createRoot } from "react-dom/client";
import { MacTransport } from "./mac-transport.mjs";
import {
  Rows3,
  Rows4,
  LayoutGrid,
  Layers3,
  Upload,
  Download,
  Sparkles,
  LoaderCircle,
  Pencil,
  Trash2,
  RefreshCw,
  Layers,
  ListEnd,
} from "lucide-react";
import {
  LibraryBig,
  Heart,
  History,
  ChartScatter,
  ListMusic,
  Search,
  Plus,
  Settings,
  PanelLeft,
  Waypoints,
  SlidersHorizontal,
  PanelRight,
  X,
  Disc3,
} from "./brand/icons";
import {
  Context,
  api,
  Button,
  FilterPills,
  total,
  Empty,
  modKey,
  shortcut,
  droppedTracks,
  hasTracks,
  noteDrop,
} from "./common";
import { BasketToggle, BasketTray } from "./basket";
import { Rows, SetView, Groups } from "./views";
import { ScatterMap } from "./scatter";
import { TrackGraph } from "./track-graph";
import { Inspector, Player } from "./deck";
import { Collection, PlaylistTree } from "./collection";
import { Dialogs, Drawers } from "./dialogs";
import { FileDrop } from "./drawers";
import { PlanBar, UserButton } from "./account";
import { LibrarySetup } from "./library-setup";
import { StartScreen, WelcomeBack } from "./start-screen";
import { harmony } from "./music.mjs";
import { beatGrid } from "./beatgrid.mjs";
import { songGroups } from "./copies.mjs";
import { indexTrack, searchTerms, matchesText } from "./track-search.mjs";
import "./style.css";
import "./more.css";
import "./polish.css";
import "./explore.css";
import "./studio.css";
import { SetCanvas } from "./set-canvas";
import "./set-canvas.css";
import { FlowView } from "./flow";
import { addToFlow, withFlow } from "./flow.mjs";
import "./flow.css";
import "./glass.css";
import "./appearance.css";
import "./layout.css";
import "./track-picker.css";
import "./library-setup.css";
import "./basket.css";
import "./precision.css";
import "./workspace-polish.css";
import "./drawers.css";
import { WorkspaceTools } from "./workspace.jsx";
import { parseQuery, inRange } from "./workspace.mjs";
import "./commands.css";
import { ShellTools, useShellTheme } from "./shell-theme";
import { HistoryButtons, TabStrip, TableModes, useShellNavigation, viewIcon } from "./shell-navigation";
import { SelectMenu } from "./select-menu";
import { PanelLeft as RailIcon, PanelRight as DetailsIcon, Settings as Gear, ListFilter, Search as Find } from "lucide-react";
import "./linear-shell.css";
import "./inspector.css";
import "./deck.css";
import "./cues.css";
import "./ux.css";
import "./brand/theme.css";
import "./track-table.css";
import "./native-win.css";
import { useSetSearch } from "./set-search";
import "./set-search.css";
import { appearance } from "./appearance.mjs";
import { loadPoint } from "./cue-standards.mjs";
const nav = [
  ["all", "All Tracks", LibraryBig],
  ["favorites", "Favorites", Heart],
  ["recent", "Recently Added", History],
  ["collection", "Sources", Disc3],
  ["map", "Scatter Map", ChartScatter],
  ["graph", "Track Graph", Waypoints],
  ["groups", "Auto Groups", Layers3],
];
const colors = [
  "var(--accent)",
  "var(--secondary)",
  "var(--warning)",
  "var(--success)",
  "var(--error)",
];
// The status region stays mounted so screen readers announce each message. As a manual popover it is
// shown in the top layer, above any open modal dialog, so background errors stay visible.
const popovers = "showPopover" in HTMLElement.prototype;
// Sort: numeric fields compare as numbers; text uses one shared collator ("Track 2" before "Track 10").
const numericSortKeys = new Set(["bpm", "energy", "duration", "rating", "bitrate"]);
const textOrder = new Intl.Collator(undefined, { numeric: true });
function Toast({ notice }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      if (notice) el.showPopover();
    } catch {}
  }, [notice]);
  return (
    <div ref={ref} className="toast" role="status" popover="manual" hidden={!popovers && !notice}>
      {notice?.text}
      {notice?.action && (
        <button type="button" onClick={notice.action.run}>
          {notice.action.label}
        </button>
      )}
    </div>
  );
}
function App() {
  const detailsButton = useRef(null);
  const [look, setLook] = useState(appearance);
  const theme = useShellTheme(look.style);
  const { linear } = theme;
  const pendingLook = useRef(Promise.resolve());
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.style = look.style;
    root.dataset.font = look.font;
  }, [look]);
  function updateLook(value) {
    setLook(value);
    // Serialize rapid changes so the last selection is saved last.
    pendingLook.current = pendingLook.current
      .then(() => api("change", { action: "appearance", value }))
      .catch(() => notify("Could not save appearance. Try again."));
  }
  const [layout, setLayout] = useState("list");
  const [narrow, setNarrow] = useState(window.innerWidth < 980);
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < 980);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const [undo, setUndo] = useState(null);
  const workspaceHistory = useRef([]);
  const editOrder = useRef(0);
  const restoringEdit = useRef(false);
  const [graphSeed, setGraphSeed] = useState(null);
  const [explorePanel, setExplorePanel] = useState(false);
  const [library, setLibrary] = useState({ tracks: [], lists: [], recent: [] }),
    [loaded, setLoaded] = useState(false),
    [startupError, setStartupError] = useState(false),
    [job, setJob] = useState({}),
    // An import started from Get started keeps that screen up until the user moves on.
    [setupImport, setSetupImport] = useState(false),
    [notice, setNotice] = useState(null),
    [page, setPage] = useState("all"),
    [panel, setPanel] = useState(null),
    [tab, setTab] = useState("Overview"),
    [modal, setDialog] = useState(null),
    [drawerState, setDrawerState] = useState(null),
    [queueIds, setQueueIds] = useState(null),
    [viewSearch, setViewSearch] = useState(""),
    [viewFilters, setViewFilters] = useState({}),
    [sorting, setSorting] = useState({}),
    [hiddenTrackColumns, setTrackColumns] = useState([]),
    [order, setManual] = useState(null),
    [checks, setChecks] = useState([]),
    [active, setActive] = useState(null),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(""),
    [manualNav, setCollapsed] = useState(null);
  const drawer = drawerState?.type ?? null;
  const setDrawer = useCallback((value) => {
    setDrawerState(current => {
      const type = typeof value === "function" ? value(current?.type ?? null) : value;
      return type ? { type } : null;
    });
  }, []);
  const setModal = useCallback((value) => {
    if (value?.type === "import") setDrawerState(value);
    else setDialog(value);
  }, []);
  const [pickerOpen, setPickerOpen] = useState(true);
  const pickerField = useRef(null);
  const [basketOpen, setBasketOpen] = useState(false);
  // The track selected in an open flow, and how to add another after it.
  const [flowNext, setFlowNext] = useState(null);
  const addNext = useRef(null);
  const [bitmap, setBitmap] = useState(false);
  const [menu, setMenu] = useState(null);
  const [gridOpen, setGridOpen] = useState(false);
  function openTrackMenu(event,track,playlist) {
    event.preventDefault();
    setMenu({x:event.clientX, y:event.clientY, track, playlist});
  }
  useEffect(() => {
    setCollapsed(null);
    setPanel(null);
  }, [narrow]);
  const [macTransport, setMacTransport] = useState(() => {
    const bridge = window.webkit?.messageHandlers?.transport;
    return bridge ? new MacTransport(bridge) : null;
  });
  const audio = useRef(macTransport),
    pendingSeek = useRef(null),
    nativeFallback = useRef(null),
    field = useRef(),
    timer = useRef();
  // A notice can carry one action, such as Undo. Notices with an action stay longer.
  const notify = useCallback((msg, action) => {
    setNotice({ text: String(msg), action });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), action ? 8000 : 4800);
  }, []);
  // `loading` holds the first paint until the app knows whether this build needs a sign-in.
  const [account, setAccount] = useState({ enabled: false, loading: true });
  const [startupOpen, setStartupOpen] = useState(false);
  const startupOpening = useRef(false);
  const initialLaunch = useRef(true);
  // Drag focus: the basket opens while tracks move and closes again unless they went into it.
  const autoBasket = useRef(false);
  const [dragCount, setDragCount] = useState(0);
  useEffect(() => {
    const onDrag = ({ detail }) => {
      setDragCount(detail.active ? detail.ids.length : 0);
      if (detail.active) {
        if (!basketOpen && !["basket", "sequence"].includes(detail.from)) {
          autoBasket.current = true;
          setBasketOpen(true);
        }
      } else if (autoBasket.current) {
        autoBasket.current = false;
        if (detail.zone !== "basket") setBasketOpen(false);
      }
    };
    window.addEventListener("srava-drag", onDrag);
    return () => window.removeEventListener("srava-drag", onDrag);
  }, [basketOpen]);
  const waveformQueue = useRef(Promise.resolve());
  const requestedWaveforms = useRef(new Map());
  const requestWaveform = useCallback((track) => {
    if (job.busy || !track?.path || track.away || track.rgbOverview) return;
    const previous = requestedWaveforms.current.get(track.id);
    if (previous && Date.now() - previous < 30000) return;
    requestedWaveforms.current.set(track.id, Date.now());
    waveformQueue.current = waveformQueue.current.then(async () => {
      const data = await api("waveform-colors", { id: track.id });
      if (data?.overview) setLibrary(current => ({
        ...current,
        tracks: current.tracks.map(t => t.id === track.id && t.path === track.path && !t.rgbOverview
          ? { ...t, rgbOverview: data.overview } : t),
      }));
    }).catch(() => {});
  }, [job.busy]);

  const refreshAccount = () =>
    api("account")
      .then(status => { setAccount(status); return status; })
      .catch(() => setAccount((a) => (a.loading ? { enabled: false } : a)));
  useEffect(() => {
    refreshAccount();
    const timer = setInterval(refreshAccount, 30000);
    const onFocus = () => refreshAccount().then(status => {
      if (status?.signedIn && status.offline)
        return api("account/refresh").then(setAccount).catch(() => {});
    });
    window.addEventListener("focus", onFocus);
    window.addEventListener("svara:plan", refreshAccount);
    const billingReturn = () => {
      window.sravaBillingReturn = false;
      return api("account/billing/sync").then(refreshAccount).catch(() => {});
    };
    window.addEventListener("srava:billing-return", billingReturn);
    if (window.sravaBillingReturn) void billingReturn();
    const googleCancelled = () => api("account/google/cancel").catch(() => {});
    window.addEventListener("srava:oauth-cancel", googleCancelled);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("svara:plan", refreshAccount);
      window.removeEventListener("srava:billing-return", billingReturn);
      window.removeEventListener("srava:oauth-cancel", googleCancelled);
    };
  }, []);
  useEffect(() => {
    if (account.sync?.last) void reload();
  }, [account.sync?.last]);
  function denied(t) {
    if (t?.offline) notify("Audio file offline. Reconnect the drive or locate the file.");
    else if (t?.away) notify("This track is not on this computer. Add the file to play it.");
    else return false;
    return true;
  }
  const reviewPending = useRef(false);
  const importControlPending = useRef(false);
  const [rekordbox, setRekordbox] = useState(null);
  const reload = async () => {
    await pendingSaves.current;
    const lib = await api("library");
    setLibrary(lib);
    setRekordbox(lib.rekordboxXml);
    setLoaded(true);
    return lib;
  };
  async function openLibrary() {
    setStartupError(false);
    try {
      const lib = await reload();
      setLook(lib.appearance);
      setLayout(lib.layout);
      setTrackColumns(lib.hiddenTrackColumns ?? []);
      setJob(lib.job);
      if (lib.recovery) {
        const message = lib.recovery.backup
          ? "Srāva opened the latest usable library snapshot. Recent changes can be missing."
          : "Srāva saved the damaged library and opened a new library.";
        notify(message);
      }
    } catch {
      setStartupError(true);
    }
  }
  // Check a linked XML even when automatic updates are off. An automatic job
  // shares the normal import queue and never changes the current library view.
  const autoSources = library.sourceSync?.autoXml || library.sourceSync?.folders?.some((folder) => folder.auto);
  useEffect(() => {
    if (!loaded || (account.enabled && !startupOpen)) return;
    let active = true, checking = false;
    const check = async () => {
      if (document.hidden || checking || reviewPending.current) return;
      checking = true;
      try {
        if (!autoSources) {
          const result = await api("rekordbox-status");
          if (active) setRekordbox(result);
          return;
        }
        const { job: next, sourceSync, rekordbox: status } = await api("source-scan");
        if (!active) return;
        setLibrary((current) => {
          const offline = new Set(sourceSync.offline);
          const changed = current.tracks.some((track) => !!track.offline !== offline.has(track.id));
          const tracks = changed ? current.tracks.map((track) =>
            !!track.offline === offline.has(track.id) ? track : { ...track, offline: offline.has(track.id) }) : current.tracks;
          return { ...current, sourceSync, tracks };
        });
        setRekordbox(status);
        if (next) setJob(next);
      } catch {
        // The next scheduled check retries if the library service is restarting.
      } finally {
        checking = false;
      }
    };
    void check();
    window.addEventListener("focus", check);
    const poll = setInterval(check, 60_000);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      clearInterval(poll);
    };
  }, [account.enabled, autoSources, loaded, startupOpen]);
  async function setSourceSync(id, enabled) {
    try {
      const sourceSync = await api("source-sync", { id, enabled });
      setLibrary((current) => ({ ...current, sourceSync }));
    } catch (error) {
      notify(error.message);
    }
  }
  async function readImport(message, work) {
    if (reviewPending.current) return;
    if (job.busy || job.paused) {
      notify(job.paused
        ? "Resume or discard the paused import first."
        : "Wait for the current import to finish.");
      return;
    }
    reviewPending.current = true;
    const view = { type: "import", setup: library.setupPending };
    setDrawerState(view);
    setBusy(message);
    try {
      const result = await work();
      if (result?.token)
        setDrawerState(current => current === view ? { ...view, review: result } : current);
    } catch (error) {
      setDrawerState(current => current === view ? { ...view, error: error.message } : current);
    } finally {
      reviewPending.current = false;
      setBusy("");
    }
  }
  function reviewRekordbox(source) {
    return readImport("Reading Rekordbox export…", () => source
      ? api("review", { sources: [source] })
      : api("rekordbox-update"));
  }
  useEffect(() => {
    const error = (e) => {
      const msg = e.reason?.message || "Operation failed";
      // A background failure must not replace a form the user is working in.
      notify(msg);
      e.preventDefault();
    };
    window.addEventListener("unhandledrejection", error);
    return () => window.removeEventListener("unhandledrejection", error);
  }, []);
  useEffect(() => {
    if (account.loading) return;
    if (!startupOpen && account.enabled) {
      if (initialLaunch.current && account.signedIn && account.persistent && account.autoOpen)
        setStartupOpen(true);
      initialLaunch.current = false;
      return;
    }
    if (loaded || startupOpening.current) return;
    startupOpening.current = true;
    void openLibrary().finally(() => { startupOpening.current = false; });
  }, [account.loading, account.enabled, account.signedIn, account.persistent, account.autoOpen, startupOpen, loaded]);
  const { tracks, lists, recent } = library;
  useEffect(() => {
    if (!loaded || !tracks.some((track) => track.path && !track.demo && !track.offline &&
      !(track.bitrate > 0) && track.duration > 0)) return;
    const directory = library.dir;
    void api("track-bitrates").then((values) => {
      if (!values.length) return;
      const byTrack = new Map(values.map(({ id, ...value }) => [id, value]));
      setLibrary((current) => current.dir !== directory ? current : {
        ...current,
        tracks: current.tracks.map((track) => {
          const value = byTrack.get(track.id);
          return value && value.path === track.path && !(track.bitrate > 0) ? { ...track, ...value } : track;
        }),
      });
    }).catch(() => {
      // Missing source files can be checked again when the library changes.
    });
  }, [loaded, library.dir, tracks.length, library.sourceSync?.offline?.length]);

  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  // Copies of one song share a number, so lists of suggestions show each song once.
  const songOf = useMemo(() => {
    const { group } = songGroups(tracks, library.alike);
    return new Map(tracks.map((t, i) => [t.id, group[i]]));
  }, [tracks, library.alike]);
  const list = lists.find((l) => l.id === page);
  const view = nav.find((n) => n[0] === page);
  const title = list?.name || view?.[1] || "All Tracks";
  const exploring = page === "map" || page === "graph";
  const flow = list?.kind === "set" ? list.flow : undefined;
  const canvas = list?.kind === "set" && (list.canvas || !!flow);
  const collapsed = manualNav ?? (narrow || exploring || list?.kind === "set");
  const usesPicker = list && !list.origin;
  const finder = useSetSearch(usesPicker && !canvas && list.kind === "set" ? list : null);
  const search = finder?.search ?? viewSearch;
  const filters = finder?.filters ?? viewFilters;
  const setSearch = finder ? value => finder.visit({ search: value }) : setViewSearch;
  const setFilters = finder
    ? value => finder.visit({ filters: typeof value === "function" ? value(filters) : value })
    : setViewFilters;
  function openFinder() {
    if (finder) {
      setPanel(false);
      setPickerOpen(true);
      if (finder.saved) finder.toggleBasket();
    }
    requestAnimationFrame(() => pickerField.current?.focus());
  }
  const trackIndex = useMemo(
    () => new Map(tracks.map((t) => [t.id, indexTrack(t)])),
    [tracks],
  );
  const smart = useMemo(() => parseQuery(search.startsWith(">") ? "" : search), [search]);
  const terms = useMemo(() => searchTerms(smart.text), [smart]);
  const details = (!linear && drawer === "queue") || ((canvas || finder) && panel !== true)
    ? false
    : exploring
      ? explorePanel
      : (panel ?? (!narrow && page !== "collection"));
  function showDetails(value) {
    if (value) {
      if (drawer === "queue") setDrawer(null);
      if (narrow) {
        setPeek(false);
        setCollapsed(true);
      }
    }
    (exploring ? setExplorePanel : setPanel)(value);
  }
  const query = useCallback(
    (t) => {
      const f = filters;
      return (
        inRange(t, smart) && matchesText(trackIndex.get(t.id).text, terms) &&
        (!f.minBpm || t.bpm >= +f.minBpm) &&
        (!f.maxBpm || t.bpm <= +f.maxBpm) &&
        (!f.minEnergy || t.energy >= +f.minEnergy) &&
        (!f.maxEnergy || t.energy <= +f.maxEnergy) &&
        (!f.minDance || t.dance >= +f.minDance) &&
        (!f.rating || t.rating >= +f.rating) &&
        (!f.artist || t.artist === f.artist) &&
        (!f.genre || f.genre === t.genre) &&
        (!f.key ||
          f.key === t.key ||
          (f.compatible && harmony(f.key, t.key)[0] >= 0.9)) &&
        (!f.mood || t.mood === f.mood) &&
        (!f.tag || t.tags.includes(f.tag) || t.ml?.tags?.includes(f.tag)) &&
        (!f.folder || t.folder === f.folder) &&
        (!f.bpmSource || t.bpmSource === f.bpmSource) &&
        (!f.noGrid || !beatGrid(t))
      );
    },
    [filters, trackIndex, terms, smart],
  );
  const rows = useMemo(() => {
    let items;
    if (list) {
      items = list.chapters
        .flatMap((c) => c.ids)
        .map((id) => byId.get(id))
        .filter(Boolean);
      if (!list.origin) return items;
    } else {
      items =
        page === "favorites"
          ? tracks.filter((t) => t.fav)
          : page === "recent" && recent.length
            ? recent.map((id) => byId.get(id)).filter(Boolean)
            : page === "recent"
              ? tracks
                  .slice()
                  .sort((a, b) => b.added - a.added)
                  .slice(0, 50)
              : tracks;
    }
    items = items.filter(t => (list || (!t.hidden && !(library.localOnly && t.away))) && query(t));
    if (order) {
      const pos = new Map(order.map((id, i) => [id, i]));
      items.sort(
        (a, b) => (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity),
      );
    }
    if (sorting.k) {
      const k = sorting.k;
      const sign = sorting.desc ? -1 : 1;
      // Pick the comparator once: a collator is much faster than localeCompare with options.
      items.sort(numericSortKeys.has(k)
        ? (a, b) => sign * ((a[k] ?? 0) - (b[k] ?? 0))
        : (a, b) => sign * textOrder.compare(String(a[k] ?? ""), String(b[k] ?? "")));
    }
    return items;
  }, [page, list, tracks, byId, recent, query, order, sorting, library.localOnly]);
  const selected = byId.get(active) || rows[0] || tracks[0];
  const cursor = useRef(-1);
  function position(q) {
    return q[cursor.current] === selected
      ? cursor.current
      : q.indexOf(selected);
  }
  const navigate = (id) => {
    if (finder && id === page) return;
    const first = lists
      .find((list) => list.id === id)
      ?.chapters.flatMap((c) => c.ids)
      .find((track) => byId.has(track));
    if (first && !playing) setActive(first);
    if (id === "collection" && !narrow) setPanel(null);
    setUndo(null);
    if (narrow) {
      setCollapsed(true);
      setPanel(false);
    }
    setExplorePanel(false);
    if (id === "graph") setGraphSeed(null);
    setPage(id);
    if (!narrow && (canvas || lists.find(l=>l.id===id)?.kind==="set")) setPanel(null);
    setPickerOpen(true);
    setViewSearch("");
    setChecks([]);
    setViewFilters({});
    setManual(null);
    setSorting({});
    setTab("Overview");
  };
  const navigation = useShellNavigation({
    linear,
    page,
    nav,
    lists,
    navigate,
    modal,
    setModal,
    snapshot: {
      search,
      filters,
      sorting,
      order,
      panel,
      explorePanel,
      tab,
      graphSeed,
      pickerOpen,
      layout,
    },
    restore: (saved) => {
      setViewSearch(saved.search);
      setViewFilters(saved.filters);
      setSorting(saved.sorting);
      setManual(saved.order);
      setPanel(saved.panel);
      setExplorePanel(saved.explorePanel);
      setTab(saved.tab);
      setGraphSeed(saved.graphSeed);
      setPickerOpen(saved.pickerOpen);
      setLayout(saved.layout);
    },
  });
  const { go, peek, setPeek } = navigation;
  const peeking = linear && collapsed && peek;
  const ViewIcon = viewIcon(page,list);
  const SettingsIcon = linear ? Gear : Settings;
  function openGraph(track) {
    go("graph");
    setGraphSeed(track.id);
  }
  useEffect(() => {
    if (loaded && !list && !view) go("all");
  }, [list, view, loaded]);
  // Clear checks only when the search changes. Edits rebuild the index and must keep the selection.
  useEffect(() => setChecks([]), [filters, terms]);
  const sortBy = (k) => {
    setManual(null);
    setSorting({ k, desc: sorting.k === k && !sorting.desc });
  };
  const setOrder = (ids) => {
    setManual(ids);
    setSorting({});
  };
  const edit = async (ids, patch) => {
    const updated = new Map(
      (await api("edit", { ids, patch })).map((t) => [t.id, t]),
    );
    setLibrary((l) => ({
      ...l,
      tracks: l.tracks.map((t) => updated.has(t.id) ? { ...updated.get(t.id), ...(t.offline && { offline: true }) } : t),
    }));
  };
  // Cue and beat grid changes go through here: saved at once, kept for undo, shown with an Undo action.
  const trackHistory = useRef([]);
  async function changeTrack(t, patch, label) {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, t[k] ?? null]));
    await edit([t.id], patch);
    trackHistory.current = [...trackHistory.current.slice(-49), { id: t.id, before, label, order: ++editOrder.current }];
    notify(label, { label: "Undo", run: undoTrackEdit });
    return true;
  }
  async function undoTrackEdit() {
    const last = trackHistory.current.pop();
    if (!last) return false;
    try {
      await edit([last.id], last.before);
      notify("Undone: " + last.label);
    } catch (error) {
      notify(error.message);
    }
    return true;
  }
  // Column choices stay with the library, as the layout does.
  function setHiddenTrackColumns(columns) {
    setTrackColumns(columns);
    api("change", { action: "track-columns", value: columns }).catch((error) => notify(error.message));
  }
  const change = async (payload) => {
    await pendingSaves.current;
    const removed = payload.action === "delete" ? lists.find((item) => item.id === payload.id) : null;
    await api("change", payload);
    if (removed) recordWorkspaceEdit(() => change({ action: "restore-deleted-list", id: removed.id }), "List deleted");
    await reload();
    if (!exploring || payload.action === "remove") setChecks([]);
  };
  const basket = library.basket ?? [];
  const basketIds = useMemo(() => new Set(basket), [basket]);
  // Show the change at once and save the edits one after another.
  const pendingSaves = useRef(Promise.resolve());
  function queueSave(payload, problem) {
    pendingSaves.current = pendingSaves.current
      .then(() => api("change", payload))
      .catch(() => {
        notify(problem);
        // Not awaited: reload waits for this queue to finish.
        void reload();
      });
  }
  function changeBasket(value, ids, update) {
    setLibrary((lib) => ({ ...lib, basket: update(lib.basket ?? []) }));
    queueSave(
      { action: "basket", value, ids },
      "Could not save the basket. Try again.",
    );
  }
  function saveFlow(list, flow) {
    const next = withFlow(list, flow);
    setLibrary((lib) => ({
      ...lib,
      lists: lib.lists.map((l) => (l.id === next.id ? next : l)),
    }));
    queueSave(
      { action: "save", list: next },
      "Could not save the flow. Your last change was undone.",
    );
  }
  const addToBasket = (ids) =>
    changeBasket("add", ids, (old) => [...new Set([...old, ...ids])]);
  const removeFromBasket = (ids) =>
    changeBasket("remove", ids, (old) => old.filter((id) => !ids.includes(id)));
  function recordWorkspaceEdit(run, label, id) {
    const entry = { run, label, id, order: ++editOrder.current };
    workspaceHistory.current = [...workspaceHistory.current.slice(-19), entry];
    if (id) setUndo(entry);
    notify(label, { label: "Undo", run: () => undoWorkspaceEdit(entry) });
  }
  async function undoWorkspaceEdit(entry = workspaceHistory.current.at(-1)) {
    if (!entry || restoringEdit.current || !workspaceHistory.current.includes(entry)) return;
    restoringEdit.current = true;
    try {
      await entry.run();
      workspaceHistory.current = workspaceHistory.current.filter((item) => item !== entry);
      setUndo(workspaceHistory.current.findLast((item) => item.id === list?.id) ?? null);
      notify("Change undone.");
    } catch (error) {
      notify(error.message, { label: "Undo", run: () => undoWorkspaceEdit(entry) });
    } finally {
      restoringEdit.current = false;
    }
  }
  function clearFilters() {
    if (finder) return finder.visit({ filters: {}, favorites: false, scope: "all" });
    const before = { search, filters };
    if (!search && !Object.keys(filters).length) return;
    setSearch("");
    setFilters({});
    recordWorkspaceEdit(() => { setSearch(before.search); setFilters(before.filters); }, "Filters cleared");
  }
  const saveList = async (next) => {
    const before = lists.find((item) => item.id === next.id);
    setLibrary((lib) => ({
      ...lib,
      lists: lib.lists.some((item) => item.id === next.id)
        ? lib.lists.map((item) => item.id === next.id ? next : item)
        : [...lib.lists, next],
    }));
    const write = pendingSaves.current.then(() => api("change", { action: "save", list: next }));
    const queued = pendingSaves.current = write.catch(() => {});
    try {
      await write;
      if (before) recordWorkspaceEdit(() => change({ action: "save", list: before }), "List updated", before.id);
      if (!exploring) setChecks([]);
    } finally {
      if (pendingSaves.current === queued) await reload();
    }
  };
  function load(t) {
    const a = audio.current;
    if (t?.offline || t?.away) {
      if (!a.paused && a.dataset.id === t?.id && account.signedIn) return;
      a.pause();
      setPlaying(false);
      a.removeAttribute("src");
      a.dataset.id = "";
      a.dataset.auto = "false";
      pendingSeek.current = null;
      a.load();
      return;
    }
    if (a.dataset.id === t?.id && a.dataset.file === (t?.path ?? "")) return;
    a.pause();
    setPlaying(false);
    a.dataset.id = t?.id || "";
    a.dataset.file = t?.path ?? "";
    a.dataset.auto = "false";
    pendingSeek.current = null;
    if (t) {
      const params = new URLSearchParams({ id: t.id });
      const macWebKit = window.webkit?.messageHandlers?.pick ||
        (navigator.vendor === "Apple Computer, Inc." && navigator.platform.startsWith("Mac"));
      // On macOS WebKit, a FLAC seek can report the new time while it plays a
      // different part of the file. An indexed ALAC copy keeps the same audio.
      if (macWebKit && /\.flac$/i.test(t.path || "")) params.set("format", "alac");
      a.src = "/audio?" + params;
    } else a.removeAttribute("src");
    a.load();
    // A Rekordbox Load mark parks the playhead, as on a CDJ.
    const start = loadPoint(t?.cues);
    if (start > 0 && start < (t.duration || Infinity)) positionAudio(start);
  }
  useEffect(() => {
    if (library.setupPending || setupImport || !audio.current) return;
    load(selected);
    setActive(selected?.id || null);
    if (nativeFallback.current && !macTransport) {
      const { id, seconds, resume } = nativeFallback.current;
      nativeFallback.current = null;
      if (selected?.id === id && !selected.away && !selected.offline) {
        positionAudio(seconds);
        if (resume) play(selected);
      }
    }
  }, [selected?.id, selected?.away, selected?.offline, selected?.path, library.setupPending, setupImport, startupOpen, account.signedIn, account.loading, macTransport]);
  const play = (t) => {
    if (denied(t)) return;
    const a = audio.current;
    a.dataset.auto = "true";
    a.play().catch((e) => {
      if (e.name === "NotAllowedError") notify("Select Play to enable audio.");
    });
  };
  function positionAudio(seconds) {
    const a = audio.current;
    a.currentTime = seconds;
    pendingSeek.current = a.seeking || !a.readyState ? seconds : null;
  }
  function playFallback() {
    const a = audio.current;
    const track = byId.get(a.dataset.id);
    if (!a.src || !track || track.away) return;
    if (new URL(a.src).pathname === "/preview") {
      notify("Cannot play this file. Check its location and format.");
      return;
    }
    // Loading the converted file resets the media clock. A failed source may
    // have lost its default start position before it could complete the seek.
    const seconds = pendingSeek.current ?? a.currentTime;
    const resume = a.dataset.auto === "true";
    a.src = "/preview?id=" + track.id;
    a.load();
    if (seconds > 0) positionAudio(seconds);
    if (resume) play(track);
  }
  function select(t, auto = false, index) {
    if (!t) return;
    if (auto === true && denied(t)) return;
    cursor.current =
      index ?? (t === selected ? position(rows) : rows.indexOf(t));
    setActive(t.id);
    load(t);
    if (auto === true) play(t);
  }
  function toggle(track) {
    const t = track?.id ? track : selected;
    if (!t) return;
    if (t.id === selected?.id && !audio.current.paused) {
      audio.current.dataset.auto = "false";
      audio.current.pause();
      setPlaying(false);
    } else select(t, true);
  }
  // The default queue follows the visible order. Edits keep their order across views.
  const queuePosition = position(rows);
  const queueTracks = useMemo(() => queueIds === null
    ? (queuePosition < 0 ? [] : rows.slice(queuePosition + 1))
    : queueIds.map(id => byId.get(id)).filter(Boolean),
    [queueIds, byId, rows, queuePosition]);
  useEffect(() => {
    if (!macTransport) return;
    const listeners = {
      playing: () => setPlaying(true),
      pause: () => setPlaying(false),
      seeked: () => { pendingSeek.current = null; },
      ended: () => { if (queueTracks.length) step(1); },
      error: ({ detail }) => {
        nativeFallback.current = { id: macTransport.dataset.id, ...detail };
        macTransport.removeAttribute("src");
        macTransport.load();
        setMacTransport(null);
        notify("Native audio stopped. Srāva switched to WebKit audio for this session.");
      },
    };
    for (const [type, listener] of Object.entries(listeners)) macTransport.addEventListener(type, listener);
    return () => {
      for (const [type, listener] of Object.entries(listeners)) macTransport.removeEventListener(type, listener);
    };
  });
  function queueNext(ids) {
    const next = [...new Set(ids)].filter((id) => {
      const track = byId.get(id);
      return track && !track.offline && !track.away;
    });
    if (!next.length) {
      if (ids.length) notify("The selected audio is unavailable.");
      return;
    }
    const added = new Set(next);
    setQueueIds((current) => [
      ...next,
      ...(current ?? queueTracks.map((track) => track.id)).filter((id) => !added.has(id)),
    ]);
    if (drawer !== "queue") notify(next.length === 1
      ? "Up next · " + byId.get(next[0]).title : next.length + " tracks queued");
  }
  function playQueued(index, auto = true) {
    const track = queueTracks[index];
    if (!track || (auto && denied(track))) return;
    if (track === selected) positionAudio(0);
    if (queueIds !== null) setQueueIds(queueTracks.slice(index + 1).map(t => t.id));
    select(track, auto, queueIds === null ? queuePosition + 1 + index : undefined);
  }
  function step(dir, auto = true, followQueue = true) {
    if (followQueue && dir > 0 && queueIds !== null && queueTracks.length) {
      const next = auto ? queueTracks.findIndex((track) => !track.offline && !track.away) : 0;
      return playQueued(next, auto);
    }
    const q = rows.length ? rows : tracks;
    const i = position(q);
    let j = i < 0 ? 0 : (i + dir + q.length) % q.length;
    if (auto) {
      let remaining = q.length;
      while (remaining && (q[j].offline || q[j].away)) {
        j = (j + dir + q.length) % q.length;
        remaining--;
      }
      if (!remaining) return;
    }
    if (q[j] === selected && selected) positionAudio(0);
    select(q[j], auto, j);
  }
  function seek(n, auto = false, track = selected) {
    if (!track || denied(track)) return;
    if (track !== selected) select(track);
    else load(selected);
    positionAudio(n);
    if (auto) play(track);
  }
  function review(mode) {
    return readImport("Reading library…", async () => {
      const picked = await api("pick", { mode });
      return picked.source
        ? await api("review", { sources: [picked.source.token] })
        : picked;
    });
  }
  function upload(files, role) {
    if (!files.length) return;
    return readImport("Copying files…", async () => {
      const tokens = [];
      for (const f of files) {
        setBusy("Copying " + (tokens.length + 1) + " of " + files.length);
        const query = new URLSearchParams({ name: f.name });
        if (role) query.set("role", role);
        tokens.push((await api("upload?" + query, f)).token);
      }
      return api("review", { tokens });
    });
  }
  async function startJob(params) {
    await api("import", params);
    setDrawerState((current) => current?.review?.token === params.token ? null : current);
    setJob({ busy: true, done: 0, total: params.selection.length, setup: params.setup });
    if (params.setup) setSetupImport(true);
  }
  async function controlImport(action) {
    if (importControlPending.current) return;
    importControlPending.current = true;
    try {
      const next = await api("import-control", { action });
      setJob(next);
      if (action === "discard") await reload();
    } catch (error) {
      notify(error.message);
    } finally {
      importControlPending.current = false;
    }
  }
  useEffect(() => {
    if (!job.busy) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const j = await api("status", {}, AbortSignal.timeout(10000));
        if (cancelled) return;
        if (!j.busy) {
          const l = await reload();
          if (cancelled) return;
          if (j.paused) {
            setJob(j);
            if (j.errors?.length) notify(j.errors.at(-1));
            return;
          }
          // Show the new imports, unless that would stop the track that is playing.
          const idle = !audio.current || audio.current.paused;
          if (j.added && !j.setup && !j.automatic && idle) {
            go("recent");
            setActive(l.recent[0]);
          }
          const title =
            j.kind === "profiles"
              ? `${j.updated} ${j.updated === 1 ? "track measured" : "tracks measured"}`
              : j.kind === "sound"
                ? `${j.updated} ${j.updated === 1 ? "sound vector" : "sound vectors"} found`
              : !j.added && j.updated
                ? `${j.updated} ${j.updated === 1 ? "track" : "tracks"} updated from Rekordbox`
                : `${j.added ?? 0} ${j.added === 1 ? "track" : "tracks"} imported` +
                  (j.updated ? `, ${j.updated} updated` : "");
          if (j.errors?.length) {
            notify(j.errors[0]);
            setModal((current) => current ?? { type: "report", title, msg: j.errors });
          }
          else if (!j.automatic || j.added || j.updated) notify(title);
        }
        setJob(j);
      } catch {
        if (!cancelled) setJob({ ...job, reconnecting: true });
      }
    }, job.reconnecting ? 2500 : 500);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [job]);
  async function doExport(ids, name, type, listId) {
    setBusy("Preparing export…");
    try {
      const { data } = await api("export", { ids, name, type, listId });
      const filename = name.replace(/[^\p{L}\p{N} ._-]/gu, "_") + "." + type;
      if (window.webkit?.messageHandlers?.save)
        window.webkit.messageHandlers.save.postMessage({ data, filename });
      else {
        const a = document.createElement("a");
        a.download = filename;
        a.href = URL.createObjectURL(
          new Blob(
            [
              type === "crate"
                ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
                : data,
            ],
            { type: "application/octet-stream" },
          ),
        );
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      }
      setModal(null);
    } finally {
      setBusy("");
    }
  }
  const store = {
    bitmap, setBitmap, openTrackMenu, theme,
    account, setAccount, refreshAccount, reloadLibrary: reload, requestWaveform, macTransport,
    showWelcome: () => { setModal(null); setStartupOpen(false); },
    openSettings: (section, accountTab) => setModal({ type: "settings", section, accountTab }),
    // Leaves Get started after an import made from it (the server already cleared setupPending).
    finishSetup: async () => {
      await change({ action: "complete-setup" });
      setSetupImport(false);
    },
    finishRestore: async ({ missing }) => {
      const restored = await reload();
      setLook(restored.appearance);
      setLayout(restored.layout);
      setTrackColumns(restored.hiddenTrackColumns ?? []);
      setJob(restored.job);
      if (missing) {
        setModal({
          type: "report",
          title: "Library restored",
          msg: [`Srāva could not find ${missing} audio ${missing === 1 ? "file" : "files"}. Put the files back in their original locations.`],
        });
      } else notify("Library restored.");
    },
    saveMix: async (data) => {
      const mixes = await api("save-mix", data);
      setLibrary((lib) => ({ ...lib, mixes }));
    },
    setMatchFork: (fork) => {
      setLibrary((lib) => ({
        ...lib,
        matchRules: { ...lib.matchRules, fork },
      }));
      api("change", { action: "match-fork", value: fork }).catch(() =>
        notify("Could not save the next-track rules. Try again."),
      );
    },
    learnRules: async (skip) => {
      const { result, text } = await api("learn", { skip });
      setLibrary((lib) => ({
        ...lib,
        matchRules: {
          ...lib.matchRules,
          last: result,
          skip: result.skipped,
          learned: result.accepted ? result : lib.matchRules?.learned,
        },
      }));
      return text;
    },
    findSound: async () => setJob(await api("sound")),
    refresh: async () => setJob(await api("refresh-collection")),
    measureAudio: async (id, force = false) => {
      const next = await api("audio-profiles", { id, force });
      if (next.busy) setJob(next);
      else await reload();
    },
    focusFolder: (folder) => {
      go("all");
      setFilters({ folder });
    },
    library,
    look,
    updateLook,
    layout,
    page,
    job,
    tracks,
    byId,
    songOf,
    rows,
    position,
    list,
    selected,
    select,
    playing,
    audio,
    step,
    toggle,
    seek,
    panel: details,
    setPanel: showDetails,
    openGraph,
    graphSeed,
    tab,
    setTab,
    modal,
    setModal,
    drawer,
    drawerState,
    setDrawer,
    queueNext,
    queueTracks,
    setQueueIds,
    customQueue: queueIds !== null,
    playQueued,
    edit,
    changeCues: (t, cues, label) => changeTrack(t, { cues }, label),
    changeGrid: (t, beatGrid, label) => changeTrack(t, { beatGrid }, label),
    undoTrackEdit,
    undoWorkspaceEdit,
    canUndoWorkspaceEdit: () => (workspaceHistory.current.at(-1)?.order ?? 0) > (trackHistory.current.at(-1)?.order ?? 0),
    clearFilters,
    relocateTrack: async (track) => {
      try {
        const file = await api("pick", { mode: "files" });
        if (!file?.token) return;
        await api("relocate", { id: track.id, token: file.token });
        await reload();
        notify("Audio file reconnected.");
      } catch (error) { notify(error.message); }
    },
    canUndoTrackEdit: () => trackHistory.current.length > 0,
    gridOpen,
    setGridOpen,
    go,
    change,
    saveList,
    saveFlow,
    flowNext,
    setFlowNext,
    addNext,
    basket,
    basketIds,
    addToBasket,
    dragCount,
    removeFromBasket,
    query,
    trackIndex,
    terms,
    search,
    setSearch,
    pickerField,
    finder,
    openFinder,
    filterLibrary: criteria => {
      go("all");
      setViewSearch("");
      setViewFilters(criteria);
    },
    filters,
    setFilters,
    sorting,
    sortBy,
    hiddenTrackColumns,
    setHiddenTrackColumns,
    setOrder,
    checks,
    setChecks,
    review,
    reviewRekordbox,
    rekordbox,
    setSourceSync,
    reviewSource: (id) => readImport("Checking folder…", () => api("source-review", { id })),
    busy,
    upload,
    startJob,
    controlImport,
    doExport,
    notify,
  };
  const numFilters = Object.keys(filters).length;
  const table = ["all", "recent", "favorites"].includes(page) || !!list?.origin;
  const arrangeRef = useRef(null);
  const harmonicFlow = useMemo(() => {
    if (list?.kind !== "set" || rows.length < 2) return "—";
    let score = 0;
    let count = 0;
    for (let i = 1; i < rows.length; i++) {
      if (!rows[i - 1].key || !rows[i].key) continue;
      score += harmony(rows[i - 1].key, rows[i].key)[0];
      count++;
    }
    return count ? Math.round(100 * score / count) + "%" : "—";
  }, [list, rows]);
  const tempo = useMemo(() => {
    if (!table && !exploring) return "";
    let low = Infinity;
    let high = 0;

    for (const track of rows) {
      if (track.bpm > 0) {
        low = Math.min(low, track.bpm);
        high = Math.max(high, track.bpm);
      }
    }
    return high ? (low === high ? low : `${low}–${high}`) + " BPM" : "";
  }, [rows, table, exploring]);
  // Drop tracks on Favorites to make them favorites.
  const favoriteDrop = {
        "data-drop-zone": "favorites",
        onDragOver: (e) => {
          if (hasTracks(e)) e.preventDefault();
        },
        onDrop: (e) => {
          const dropped = droppedTracks(e);
          if (!dropped.length) return;
          e.preventDefault();
          noteDrop("favorites");
          const ids = dropped.filter((id) => !byId.get(id)?.fav);
          if (!ids.length) return notify("Already in Favorites.");
          edit(ids, { fav: true });
          notify(
            ids.length === 1
              ? "Added " + (byId.get(ids[0])?.title ?? "the track") + " to Favorites."
              : "Added " + ids.length + " tracks to Favorites.",
          );
        },
      };
  function navButton([id, label, LegacyIcon]) {
    const Icon = linear ? viewIcon(id) : LegacyIcon;
    return (
      <button
        key={id}
        className={page === id ? "active" : ""}
        title={label} aria-label={label}
        aria-current={page === id ? "page" : undefined}
        onClick={() => go(id)}
        {...(id === "favorites" ? favoriteDrop : {})}
      >
        <Icon size={18} />
        <span>{label}</span>
        {id === "all" && <small>{tracks.length}</small>}
      </button>
    );
  }
  const trackCount = (flow?.nodes ?? rows).length;
  const collectionTotals = (
    <>
      <span>{trackCount.toLocaleString()} {trackCount === 1 ? "track" : "tracks"}</span>
      {flow && <span>{rows.length} on the main path</span>}
      <span>{total(rows)}</span>
      {!linear && tempo && <span>{tempo}</span>}
      {(canvas || (linear && list?.kind === "set")) && (
        <span title="Average key compatibility for consecutive tracks with known keys on the main path">
          {linear ? "Flow score" : "Harmonic flow"} {harmonicFlow}
        </span>
      )}
    </>
  );
  const trackLabel = (count) => count.toLocaleString() + (count === 1 ? " track" : " tracks");
  const trackStatus = useMemo(() => {
    // Every track table shows the same status strip.
    if (!table) return null;
    const formats = new Map();
    let noGrid = 0;
    let low = Infinity;
    let high = 0;
    for (const track of rows) {
      const format = track.path?.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase() || track.codec?.toUpperCase();
      if (format) {
        const label = format === "AIF" ? "AIFF" : format;
        formats.set(label, (formats.get(label) || 0) + 1);
      }
      if (!beatGrid(track)) noGrid++;
      if (track.bpm > 0) {
        low = Math.min(low, track.bpm);
        high = Math.max(high, track.bpm);
      }
    }
    const bins = Array(10).fill(0);
    for (const { bpm } of rows) {
      if (bpm > 0) bins[high === low ? 4 : Math.min(9, Math.floor(10 * (bpm - low) / (high - low)))]++;
    }
    const peak = Math.max(1, ...bins);
    const leading = [...formats].sort(([, a], [, b]) => b - a);
    const fileCount = leading.reduce((sum, [, count]) => sum + count, 0);
    const summary = leading.slice(0, 3);
    if (leading.length > 3) summary.push(["Other", leading.slice(3).reduce((sum, [, count]) => sum + count, 0)]);
    return {
      noGrid, bins: bins.map((count) => count / peak),
      formats: summary.map(([name, count]) => name + " " + Math.round(100 * count / fileCount) + "%"),
    };
  }, [table, rows]);
  const sourceStatus = library.sourceSync;
  let statusModules = [
    [title, trackLabel(trackCount)],
    ["Duration", total(rows)],
  ];
  if (list) {
    statusModules[0][0] = list.kind === "set" ? "Set" : "Playlist";
    if (flow) statusModules.push(["Main path", trackLabel(rows.length)]);
    if (list.kind === "set" && harmonicFlow !== "—")
      statusModules.push(["Flow score", harmonicFlow]);
    else if (list.origin === "rekordbox") statusModules.push(["Source", "Rekordbox"]);
  } else if (exploring) {
    statusModules = [
      ["Track pool", trackLabel(rows.length)],
      ["Tempo", tempo || trackLabel(rows.filter((track) => track.bpm > 0).length) + " with BPM"],
    ];
  } else if (page === "collection") {
    const folders = sourceStatus?.folders.length ?? 0;
    statusModules = [
      ["Sources", folders + (folders === 1 ? " folder" : " folders")],
      ["Rekordbox", rekordbox?.missing ? "Export missing" : rekordbox?.changed ? "Update ready" : rekordbox ? "Linked" : "Unlinked"],
    ];
    if (job.busy || job.paused) statusModules.push(["Import", job.paused ? "Paused" : "In progress"]);
  } else if (page === "groups") {
    statusModules = [["Group pool", trackLabel(rows.length)], ["Duration", total(rows)]];
  } else if (tempo) statusModules.push(["Tempo", tempo]);
  if (checks.length && page !== "collection" && !exploring)
    statusModules.push(["Selection", trackLabel(checks.length)]);
  const localOnly = page === "all" && tracks.some((t) => t.away) && (
    <label>
      <input
        type="checkbox"
        checked={!!library.localOnly}
        onChange={(e) => change({ action: "local-only", value: e.target.checked })}
      />
      On this computer
    </label>
  );
  const viewHeader = (
    <div className="heading">
      <div className="heading-title">
        <h1>
          {linear && <ViewIcon size={16} strokeWidth={1.6} />}
          <span title={title}>{title}</span>
          {list && (
            <Button
              icon={Pencil}
              label="Edit list"
              onClick={() => setModal({ type: "rename", list })}
            />
          )}
        </h1>
        {!linear && !exploring && page !== "collection" && (
          <div className="library-summary">{collectionTotals}{localOnly}</div>
        )}
      </div>
      {page !== "collection" && (
        <div className="controls">
          {checks.length === 1 && !exploring ? (
            <>
              <Button onClick={() => setChecks([])} icon={X}>
                {checks.length} selected
              </Button>
              <Button
                icon={Plus}
                onClick={(e) => setModal({ type: "add", anchor: e.currentTarget, ids: checks })}
              >
                Add to
              </Button>
              <Button
                icon={Layers}
                label="Add selected to basket"
                onClick={() => {
                  addToBasket(checks);
                  setChecks([]);
                }}
              />
              <Button
                icon={Trash2}
                label="Remove tracks"
                onClick={() => setModal({ type: "remove", ids: checks })}
              />
            </>
          ) : (
            <>
              {linear && table && (
                <TableModes
                  layout={layout}
                  split={details && layout === "list"}
                  choose={(mode) => {
                    const id = mode === "split" ? "list" : mode;
                    showDetails(mode === "split");
                    setLayout(id);
                    api("change", { action: "layout", value: id });
                  }}
                />
              )}
              {!linear && table && (
                <div className="modes" role="group" aria-label="Library view">
                  {[
                    [LayoutGrid, "grid", "Vinyl Grid"],
                    [Rows3, "list", "Crate Table"],
                    [Rows4, "dense", "Compact list"],
                  ].map(([Icon, id, label]) => (
                    <Button
                      key={id}
                      label={label}
                      icon={Icon}
                      size={16}
                      aria-pressed={layout === id}
                      className="mode"
                      onClick={() => {
                        setLayout(id);
                        api("change", { action: "layout", value: id });
                      }}
                    >
                      {id !== "dense" && <span>{label}</span>}
                    </Button>
                  ))}
                </div>
              )}
              {undo && list && !flow && undo.id === list.id && (
                <Button
                  onClick={() => undoWorkspaceEdit(undo)}
                >
                  Undo
                </Button>
              )}
              {list?.origin && (
                <Button
                  icon={Plus}
                  onClick={() =>
                    setModal({
                      type: "create",
                      kind: "set",
                      name: list.name,
                      ids: rows.map((t) => t.id),
                    })
                  }
                >
                  New set
                </Button>
              )}
              {order && !(linear && table) && (
                <Button
                  icon={X}
                  label="Reset order"
                  onClick={() => setOrder(null)}
                />
              )}
              {canvas || (linear && list?.kind === "set") ? (
                <Button
                  label="Auto-arrange"
                  icon={Sparkles}
                  disabled={(flow?.nodes ?? rows).length < 2}
                  onClick={() =>
                    flow
                      ? arrangeRef.current?.()
                      : setModal({ type: "sort", list })
                  }
                >
                  <span>Auto-arrange</span>
                </Button>
              ) : (
                (!linear || !usesPicker) && (
                  <Button
                    label={numFilters ? "Filters (" + numFilters + ")" : "Filters"}
                    icon={linear ? ListFilter : SlidersHorizontal}
                    className={numFilters ? "on" : ""}
                    onClick={(e) => setModal({ type: "filters", anchor: e.currentTarget })}
                  >
                    <span>Filters</span>
                    {numFilters ? " (" + numFilters + ")" : ""}
                  </Button>
                )
              )}
              {linear && table && (
                <SelectMenu
                  aria-label="Display and sort"
                  value={page === "all" ? sorting.k || "sort" : "sort"}
                  notifyOnReselect={page === "all"}
                  onValueChange={(key) => {
                    if (key === "smart") setModal({ type: "sort", list });
                    else if (key === "reset") setOrder(null);
                    else if (key !== "sort") sortBy(key);
                  }}
                >
                  <option value="sort">Sort</option>
                  <option value="title">Title</option>
                  <option value="artist">Artist</option>
                  <option value="bpm">BPM</option>
                  <option value="energy">Energy</option>
                  <option value="rating">Rating</option>
                  <option value="bitrate">Bitrate</option>
                  <option value="key">Key</option>
                  <option value="duration">Duration</option>
                  {page === "all" && <option value="genre">Genre</option>}
                  <option value="smart">Smart sort</option>
                  <option value="reset">Reset order</option>
                </SelectMenu>
              )}
              {(table || list) &&
                !canvas &&
                !(linear && (table || list?.kind === "set")) && (
                  <Button
                    label="Smart sort"
                    icon={Sparkles}
                    className="smart"
                    disabled={rows.length < 2}
                    onClick={() => setModal({ type: "sort", list })}
                  >
                    <span>Smart sort</span>
                  </Button>
                )}
            </>
          )}
          {usesPicker && !canvas && (
            <Button
              icon={Plus}
              label="Add tracks"
              onClick={openFinder}
            >
              <span>Add tracks</span>
            </Button>
          )}
          {!exploring && (
            <Button
              icon={Download}
              className="outline"
              label={
                canvas || (linear && list?.kind === "set")
                  ? "Export set"
                  : "Export"
              }
              children={
                canvas || linear ? (
                  <span>{list?.kind === "set" ? "Export set" : "Export"}</span>
                ) : undefined
              }
              disabled={!rows.length}
              onClick={(e) =>
                setModal({
                  type: "export", anchor: e.currentTarget,
                  name: title,
                  listId: checks.length ? undefined : list?.id,
                  ids: checks.length ? checks : rows.map((t) => t.id),
                })
              }
            />
          )}
          {!details && !canvas && selected && !(linear && table) && (
            <Button
              icon={linear ? DetailsIcon : PanelRight}
              label="Show details"
              ref={detailsButton}
              onClick={(event) => {
                showDetails(true);
                if (event.detail === 0)
                  requestAnimationFrame(() =>
                    document
                      .getElementById("track-details")
                      ?.focus({ preventScroll: true }),
                  );
              }}
            />
          )}
        </div>
      )}
    </div>
  );
  if (account.loading) return <div className="shell-boot" aria-busy="true" />;
  if (account.enabled && !startupOpen) {
    const enter = () => setStartupOpen(true);
    if (account.signedIn)
      return <WelcomeBack account={account} onOpen={enter} onChange={setAccount} />;
    return <StartScreen account={account} onDone={setAccount} onOpen={enter} />;
  }
  // Get started stays up after its import so the last step (first set) can be offered.
  if (library.setupPending || (setupImport))
    return (
      <Context.Provider value={store}>
        {account.enabled && <div className="setup-account"><UserButton /></div>}
        <LibrarySetup />
        <FileDrop />
        <Drawers />
        <Dialogs />
      </Context.Provider>
    );
  return (
    <Context.Provider value={store}>
      <div
        className={
          "shell " + (collapsed ? "collapsed " : "") + (narrow ? "narrow " : "") + (peeking ? "peeking" : "")
        }
      >
        <header
          className="top"
          onMouseDown={(event) => {
            if (event.button === 0 && !event.target.closest("button, input, [data-no-drag]"))
              window.webkit?.messageHandlers?.dragWindow?.postMessage(null);
          }}
        >
          <div className="top-left">
            <Button
              icon={linear ? RailIcon : PanelLeft}
              label="Toggle sidebar"
              aria-expanded={!collapsed || peeking}
              aria-controls="library-nav"
              onClick={() => {
                setPeek(false);
                if (narrow && collapsed && details) showDetails(false);
                setCollapsed(!collapsed);
              }}
            />
            {linear && <HistoryButtons navigation={navigation}/>}
            <button
              className="brand"
              onClick={() => go("all")}
              aria-label="Srāva home"
            >
              <i className="brand-mark" aria-hidden="true" />
            </button>
          </div>
          {linear && <TabStrip navigation={navigation}/>}
          {finder ? (
            <button type="button" className="search" data-no-drag aria-label="Search" onClick={openFinder}>
              <Find size={14} /><kbd>{shortcut("K")}</kbd>
            </button>
          ) : <div className="search" data-no-drag onClick={e=>{if(!e.target.closest("button"))field.current?.focus()}}>
            {linear ? <Find size={14}/> : <Search size={14}/> }
            <input
              ref={field}
              aria-label="Search"
              title={"Search tracks and commands (" + shortcut("K") + ")"}
              onKeyDown={e => { if(e.key==="Escape") { e.preventDefault(); setSearch(""); e.currentTarget.blur(); } }}
              placeholder={
                page === "collection"
                  ? "Search folders…"
                  : usesPicker
                    ? "Find tracks to add…"
                    : "Search tracks, key:9A bpm:170-176 or > commands"
              }
              value={search}
              onChange={(e) => {
                if (canvas && !pickerOpen) setPickerOpen(true);
                setSearch(e.target.value);
              }}
            />
            {search ? (
              <Button
                icon={X}
                label="Clear search"
                onClick={() => setSearch("")}
              />
            ) : (
              <kbd>{modKey === "⌘" ? "⌘K" : "Ctrl K"}</kbd>
            )}
          </div>}
          <div className="top-right">
            {job.busy ? (
              <span className="status" title={job.name} role="status" data-no-drag>
                <LoaderCircle size={15} />
                {job.reconnecting ? "Reconnecting…" : job.total
                  ? (job.stage || "Analyzing") +
                    " " +
                    job.done +
                    "/" +
                    job.total
                  : "Reading collection…"}
              </span>
            ) : (
              <button
                className="status"
                onClick={() => go("collection")}
                title="Open library sources"
              >
                <i />
                <span>{library.collection?.root?.split(/[\\/]/).filter(Boolean).at(-1) || "Local library"}</span>
              </button>
            )}
            {rekordbox?.changed && !job.busy && !job.paused && (
              <span className="rekordbox-update">
                <Button
                  icon={RefreshCw}
                  disabled={!!busy}
                  title={"Review changes in " + rekordbox.name}
                  onClick={() => reviewRekordbox()}
                >
                  <span>Rekordbox updated</span>
                </Button>
                <Button
                  icon={X}
                  size={14}
                  label="Dismiss Rekordbox update"
                  onClick={() =>
                    change({ action: "dismiss-rekordbox" }).catch(notify)
                  }
                />
              </span>
            )}
            {job.paused && (
              <>
                <Button onClick={() => controlImport("discard")}>Keep imported tracks only</Button>
                <Button className="primary" onClick={() => controlImport("resume")}>Resume import</Button>
              </>
            )}
            <Button icon={ListEnd} label="Queue" aria-expanded={drawer === "queue"} onClick={() => setDrawer(drawer === "queue" ? null : "queue")}>
              <span>Queue</span>
            </Button>
            <BasketToggle open={basketOpen} setOpen={setBasketOpen} />
            <Button
              icon={Upload}
              label="Import Music"
              className="primary"
              disabled={!loaded || !!busy || job.busy || job.paused}
              aria-expanded={drawer === "import"}
              onClick={() => setDrawer(drawer === "import" ? null : "import")}
            >
              <span>{linear ? "Import" : "Import Music"}</span>
            </Button>
            {account.enabled && <UserButton />}
          </div>
        </header>
        {narrow && !collapsed && (
          <button
            className="nav-shade"
            aria-label="Close navigation"
            onClick={() => setCollapsed(true)}
          />
        )}
        {linear && collapsed && !peek && <div className="rail-edge" onPointerEnter={()=>setPeek(true)} />}
        <nav id="library-nav" aria-label="Library navigation"
          inert={linear && collapsed && !peeking}
          onPointerLeave={()=>setPeek(false)}
          onKeyDown={e=>{if(e.key==="Escape"&&peeking){e.preventDefault();setPeek(false)}}}
        >
          <section className="nav-tree">
            <h4>Library</h4>
            {nav.slice(0, 4).map(navButton)}
            <h4>Explore</h4>
            {nav.slice(4).map(navButton)}
            {["set", "playlist"].map((kind) => (
              <div className="navgroup" key={kind}>
                <h4>
                  {kind === "set" ? "DJ Sets" : "Playlists"}
                  <Button
                    label={kind === "set" ? "New DJ set" : "New playlist"}
                    icon={Plus}
                    onClick={() => setModal({ type: "create", kind })}
                  />
                </h4>
                {lists
                  .filter((l) => l.kind === kind && !l.origin)
                  .map((l, i) => (
                    <button
                      key={l.id} data-list-id={l.id} data-drop-zone="list"
                      title={l.name} aria-label={l.name}
                      className={page === l.id ? "active" : ""}
                      onClick={() => go(l.id)}
                      onDragOver={(event) => {
                        if (!hasTracks(event)) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(e) => {
                        const dropped = droppedTracks(e);
                        if (!dropped.length) return;
                        e.preventDefault();
                        noteDrop("list");
                        const ids = dropped.filter(
                          (id) =>
                            !(l.flow
                              ? l.flow.nodes.some((n) => n.id === id)
                              : l.chapters.some((c) => c.ids.includes(id))),
                        );
                        if (ids.length && l.flow) {
                          saveList(withFlow(l, addToFlow(l.flow, ids)));
                          notify("Added to " + l.name);
                        } else if (ids.length) {
                          saveList({
                            ...l,
                            chapters: l.chapters.map((c, i) =>
                              i ? c : { ...c, ids: c.ids.concat(ids) },
                            ),
                          });
                          notify("Added to " + l.name);
                        } else notify("Already in " + l.name);
                      }}
                    >
                      {kind === "set" ? (
                        <Disc3 size={17} color={linear ? "currentColor" : colors[i % colors.length]} />
                      ) : (
                        <ListMusic size={17} />
                      )}
                      <span>{l.name}</span>
                      {linear && <small>{l.flow?.nodes.length ?? l.chapters.reduce((n,c)=>n+c.ids.length,0)}</small>}
                    </button>
                  ))}
                {!lists.some((l) => l.kind === kind && !l.origin) && (
                  <button onClick={() => setModal({ type: "create", kind })}>
                    <Plus size={16} />
                    <span>New {kind}</span>
                  </button>
                )}
              </div>
            ))}
            <PlaylistTree
              lists={lists.filter((l) => l.origin === "rekordbox")}
              active={page}
            />
          </section>
          <div className="navbottom">
            <button
              aria-label="Settings"
              onClick={() => setModal({ type: "settings" })}
            >
              <SettingsIcon size={18} />
              <span>Settings</span>
            </button>
          </div>
        </nav>
        <main className={exploring ? "exploring" : undefined}>
          {linear && viewHeader}
          <div key="workspace" className="workspace">
            <PlanBar />
            {!linear && viewHeader}
            {!finder && numFilters > 0 && page !== "collection" && (
              <FilterPills />
            )}
            {page === "collection" ? (
              <Collection search={search} />
            ) : flow ? (
              <FlowView
                arrangeRef={arrangeRef}
                key={page}
                list={list}
                open={pickerOpen}
                setOpen={setPickerOpen}
              />
            ) : canvas ? (
              <SetCanvas
                key={page}
                list={list}
                open={pickerOpen}
                setOpen={setPickerOpen}
              />
            ) : list && !list.origin ? (
              <SetView key={page} list={list} open={pickerOpen && !details} setOpen={setPickerOpen} />
            ) : page === "map" && tracks.length ? (
              <ScatterMap rows={rows} />
            ) : page === "graph" && tracks.length ? (
              <TrackGraph key={graphSeed || "current"} rows={rows} />
            ) : startupError ? (
              <Empty>
                <p role="alert">Srāva could not open the library.</p>
                <Button onClick={openLibrary}>Try again</Button>
              </Empty>
            ) : !loaded ? (
              <div role="status" className="library-loading">
                Loading library…
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} />
                ))}
              </div>
            ) : !rows.length ? (
              <Empty>
                {!tracks.length
                  ? "Import music to start your library."
                  : "No matching tracks."}
                {tracks.length && (search || numFilters) ? (
                  <Button
                    onClick={clearFilters}
                  >
                    Clear filters
                  </Button>
                ) : tracks.length ? (
                  <Button onClick={() => go("all")}>View all tracks</Button>
                ) : (
                  <Button onClick={() => setModal({ type: "import" })}>
                    Import music
                  </Button>
                )}
              </Empty>
            ) : page === "groups" ? (
              <Groups rows={rows} />
            ) : (
              <>
                {!!list?.omitted && (
                  <div className="playlist-info">
                    {list.omitted} {list.omitted === 1 ? "entry" : "entries"}{" "}
                    outside the linked folder
                  </div>
                )}
                <Rows key={page + layout} rows={rows} />
              </>
            )}
            {basketOpen && <BasketTray close={() => setBasketOpen(false)} />}
            {linear && loaded && !startupError && (
              <div className="collection-status">
                {trackStatus ? (
                  <div className="track-status" aria-label="View status" role="region">
                    <div className="track-status-summary" role="status">
                      <span><b>{trackLabel(trackCount)}</b> · {total(rows)}</span>
                      {tempo && <span>{tempo}<i className="status-tempo-bars" aria-hidden="true">
                        {trackStatus.bins.map((level, index) => <i key={index} style={{ "--level": level }} />)}
                      </i></span>}
                      {!!trackStatus.formats.length && <span>{trackStatus.formats.join(" / ")}</span>}
                      {list?.origin === "rekordbox" && <span>Linked to Rekordbox</span>}
                      {!!checks.length && <span>{trackLabel(checks.length)} selected</span>}
                    </div>
                    {!!trackStatus.noGrid && <button type="button" aria-pressed={!!filters.noGrid}
                      onClick={() => setFilters((before) => {
                        const next = { ...before };
                        if (next.noGrid) delete next.noGrid;
                        else next.noGrid = "on";
                        return next;
                      })}>
                      {trackStatus.noGrid.toLocaleString()} no grid · {filters.noGrid ? "Show all" : "Inspect"}
                    </button>}
                  </div>
                ) : (
                  <div className="workspace-meters library-summary" role="status" aria-label="View status">
                    {statusModules.map(([label, value]) => <div key={label} className="workspace-meter">
                      <span>{label}</span><strong>{value}</strong>
                    </div>)}
                  </div>
                )}
                {localOnly}
              </div>
            )}
          </div>
          <AnimatePresence initial={false}>
            {details && <Inspector key="inspector" trigger={detailsButton} />}
          </AnimatePresence>
        </main>
        {!macTransport && <audio
          ref={audio}
          preload="none"
          onError={playFallback}
          onSeeked={(event) => {
            if (!event.currentTarget.seeking) pendingSeek.current = null;
          }}
          onPlaying={(event) => { if (!event.currentTarget.paused) setPlaying(true); }}
          onPause={(event) => { if (event.currentTarget.paused) setPlaying(false); }}
          onEnded={() => {
            if (queueTracks.length) step(1);
          }}
        />}
        <Player />
        {__SHELL_DEV__ && <ShellTools theme={theme}/>}
        {loaded && <WorkspaceTools {...{menu, setMenu, collapsed, setCollapsed, field, usesPicker, canvas, setPickerOpen, basketOpen, setBasketOpen}} />}
        <FileDrop />
        <Drawers />
        <Dialogs />
        <Toast notice={notice} />
        {busy && !reviewPending.current && (
          <div className="busy">
            <LoaderCircle />
            {busy}
          </div>
        )}
      </div>
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")).render(<App />);
