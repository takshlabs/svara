import { useEffect, useRef, useState } from "react";
import {
  ListPlus,
  Layers,
  Play,
  AudioLines,
  FolderOpen,
  Flag,
  MoreHorizontal,
  Plus,
  X,
  Trash2,
} from "lucide-react";
import { useApp, api, Button, revealLabel } from "./common";
import { addToFlow, withFlow } from "./flow.mjs";
import { useCueTools } from "./cue-tools";

function BatchBar() {
  const { checks, setChecks, setModal, queueNext, addToBasket, edit, notify } =
    useApp();
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  async function apply(e) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const tag = fields.get("tag").trim(),
      bpm = Number(fields.get("bpm"));
    if (!tag && !bpm) return notify("Enter a tag or BPM.");
    setPending(true);
    try {
      await edit(checks, { ...(tag && { addTag: tag }), ...(bpm && { bpm }) });
      setEditing(false);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="batch-bar" role="toolbar" aria-label="Selected tracks">
      <strong>{checks.length} selected</strong>
      {editing ? (
        <form
          onSubmit={apply}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(false);
            }
          }}
        >
          <input
            name="tag"
            autoFocus
            placeholder="Add tag"
            aria-label="Add tag"
            maxLength={200}
          />
          <input
            name="bpm"
            type="number"
            min="1"
            max="320"
            step="any"
            placeholder="BPM"
            aria-label="Set BPM"
          />
          <button disabled={pending}>Apply</button>
          <button type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <Button icon={ListPlus} onClick={() => queueNext(checks)}>
            Play next
          </Button>
          <Button
            icon={Plus}
            onClick={(e) => setModal({ type: "add", anchor: e.currentTarget, ids: checks })}
          >
            Add to set ▾
          </Button>
          <Button onClick={() => setEditing(true)}>Tag / BPM</Button>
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
      )}
      <Button
        icon={X}
        label="Clear selection (Esc)"
        onClick={() => setChecks([])}
      />
    </div>
  );
}

function TrackMenu({ menu, close, inspect }) {
  const { byId, selected, rows, select, queueNext, addToBasket, setModal, go } =
    useApp();
  const ref = useRef(null);
  useEffect(() => {
    function outside(e) {
      if (!ref.current?.contains(e.target)) close();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [close]);
  const { playlist, track } = menu;
  const ids = playlist
    ? playlist.chapters.flatMap((c) => c.ids).filter((id) => byId.has(id))
    : [track.id];
  const t = track || byId.get(ids[0]);
  const next = rows[rows.indexOf(t) + 1];
  const pair = playlist
    ? [t, byId.get(ids[1])]
    : selected && t !== selected
      ? [selected, t]
      : [t, next || rows.find((x) => x !== t)];
  const items = [
    ...(playlist ? [[FolderOpen, "Open playlist", () => go(playlist.id)]] : []),
    [
      Play,
      "Play now",
      () => {
        select(t, true);
        if (ids.length > 1) queueNext(ids.slice(1));
      },
    ],
    [ListPlus, "Play next", () => queueNext(ids)],
    [Layers, "Add to basket", () => addToBasket(ids)],
    [Plus, "Add to set", () => setModal({ type: "add", ids })],
    [
      AudioLines,
      "Preview transition",
      () =>
        setModal({ type: "preview", a: pair[0], b: pair[1], audition: true }),
      !pair[1],
    ],
    [
      FolderOpen,
      revealLabel,
      () => api("reveal", { id: t.id }),
      t?.away,
    ],
    [Flag, "Inspect cues", () => inspect(t)],
    [MoreHorizontal, "More actions", () => setModal({ type: "actions", t })],
  ];
  return (
    <div
      className="studio-menu"
      role="menu"
      ref={ref}
      style={{
        left: Math.max(6, Math.min(innerWidth - 236, menu.x)),
        top: Math.max(6, Math.min(innerHeight - 365, menu.y)),
      }}
    >
      <strong>{playlist?.name || t.title}</strong>
      {items.map(([icon, label, action, disabled], i) => (
        <Button
          role="menuitem"
          autoFocus={i === 0}
          key={label}
          icon={icon}
          disabled={disabled || (!t && i > 0)}
          onClick={() => {
            close();
            action();
          }}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

export function WorkspaceTools({
  menu,
  setMenu,
  collapsed,
  setCollapsed,
  field,
  usesPicker,
  canvas,
  setPickerOpen,
  basketOpen,
  setBasketOpen,
}) {
  const {
    library,
    list,
    byId,
    selected,
    select,
    step,
    toggle,
    playing,
    checks,
    setChecks,
    setModal,
    modal,
    drawer,
    setDrawer,
    queueNext,
    queueTracks,
    customQueue,
    setQueueIds,
    tab,
    go,
    notify,
    search,
    setSearch,
    pickerField,
    finder,
    openFinder,
    edit,
    panel,
    setPanel,
    setTab,
    measureAudio,
    doExport,
    setBitmap,
    saveList,
    page,
    look,
    updateLook,
    undoTrackEdit,
    canUndoTrackEdit,
    undoWorkspaceEdit,
    canUndoWorkspaceEdit,
    gridOpen,
    setGridOpen,
    addToBasket,
  } = useApp();
  const cueTools = useCueTools();
  const [preview, setPreview] = useState(false);
  const [palette, setPalette] = useState(false);
  const [index, setIndex] = useState(0);
  const [activeSet, setActiveSet] = useState(null);
  useEffect(() => {
    if (list?.kind === "set" && !list.origin) setActiveSet(list.id);
  }, [list]);
  const target = library.lists.find((l) => l.id === activeSet);
  const commands = [
    ["Go to All Tracks", () => go("all")],
    ["Go to Scatter Map", () => go("map")],
    ["Go to Track Graph", () => go("graph")],
    ["Analyze unscanned tracks", () => measureAudio()],
    [
      "Export set to Rekordbox",
      () => {
        if (!target) return notify("Open a DJ set first.");
        return doExport(
          target.chapters.flatMap((c) => c.ids),
          target.name,
          "xml",
          target.id,
        );
      },
    ],
    [
      "Toggle 1-bit artwork",
      () => {
        setDrawer(null);
        setBitmap((v) => !v);
        setPanel(true);
        setTab("Overview");
      },
    ],
    ["Show queue", () => setDrawer("queue")],
    ["Import Music", () => setDrawer("import")],
  ].filter(([label]) =>
    label.toLowerCase().includes(search.slice(1).trim().toLowerCase()),
  );
  const commandMode = search.startsWith(">") || (palette && !search);
  useEffect(() => {
    function dismiss(e) {
      if (e.target.closest(".commands")) return;
      if (e.target !== field.current && e.target !== pickerField.current) {
        setPalette(false);
        if (search.startsWith(">")) setSearch("");
      }
    }
    if (!commandMode && !palette) return;
    const resize = () => setPalette(false);
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("resize", resize);
    };
  }, [commandMode, palette, search]);
  useEffect(() => setIndex(0), [search]);
  function run(command) {
    if (!command) return;
    setPalette(false);
    setSearch("");
    document.activeElement?.blur();
    command[1]();
  }
  function inspect(t) {
    select(t);
    setDrawer(null);
    setPanel(true);
    setTab("Cues");
  }
  async function quickAdd(ids) {
    if (!target) return setModal({ type: "add", ids });
    const used = new Set(
      target.flow
        ? target.flow.nodes.map((n) => n.id)
        : target.chapters.flatMap((c) => c.ids),
    );
    const extra = ids.filter((id) => !used.has(id));
    if (!extra.length) return notify("Already in " + target.name);
    await saveList(
      target.flow
        ? withFlow(target, addToFlow(target.flow, extra))
        : {
            ...target,
            chapters: target.chapters.map((c, i) =>
              i === target.chapters.length - 1
                ? { ...c, ids: c.ids.concat(extra) }
                : c,
            ),
          },
    );
    notify("Added to " + target.name);
  }
  useEffect(() => {
    function context(e) {
      if (
        e.defaultPrevented ||
        modal ||
        e.target.closest("input,textarea,[contenteditable=true]")
      )
        return;
      const item = e.target.closest("[data-track-id],[data-list-id]");
      if (!item) return;
      const track = byId.get(item.dataset.trackId),
        playlist = library.lists.find((l) => l.id === item.dataset.listId);
      if (!track && !playlist) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, track, playlist });
    }
    function key(e) {
      if (modal || e.defaultPrevented || e.isComposing || e.altKey) return;
      if (e.key === "Escape" && palette && !commandMode) setPalette(false);
      const cmd = e.metaKey || e.ctrlKey;
      if (cmd) {
        if (e.code === "KeyK" || e.key.toLowerCase()==="k") {
          e.preventDefault();
          if (finder) return openFinder();
          setPalette(true);
          if (usesPicker && canvas) setPickerOpen(true);
          requestAnimationFrame(() => {
            const input = (usesPicker && pickerField.current) || field.current;
            input?.focus();
            input?.select();
          });
        } else if (e.code === "Backslash" || e.key === "\\") {
          e.preventDefault();
          setCollapsed(!collapsed);
        } else if (e.code === "KeyI") {
          e.preventDefault();
          setDrawer(null);
          setPanel(!panel);
        } else if (e.shiftKey && e.code === "KeyQ") {
          e.preventDefault();
          setDrawer(drawer === "queue" ? null : "queue");
        } else if (
          e.code === "KeyZ" &&
          !e.shiftKey &&
          (canUndoWorkspaceEdit() || canUndoTrackEdit()) &&
          // A Flow keeps its own undo.
          !document.querySelector(".flow-board") &&
          !e.target.closest("input,select,textarea,[contenteditable=true]")
        ) {
          e.preventDefault();
          if (canUndoWorkspaceEdit()) undoWorkspaceEdit();
          else undoTrackEdit();
        }
        return;
      }
      if (menu) {
        if (e.key === "Escape") {
          e.preventDefault();
          setMenu(null);
        }
        if (["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          const items = [
            ...document.querySelectorAll(
              ".studio-menu [role=menuitem]:enabled",
            ),
          ];
          const i = items.indexOf(e.target);
          items[
            (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
          ]?.focus();
        }
        return;
      }
      if (
        commandMode &&
        ["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(e.key)
      ) {
        e.preventDefault();
        if (e.key === "Enter") run(commands[index]);
        else if (e.key === "Escape") {
          setPalette(false);
          setSearch("");
        } else if (commands.length)
          setIndex(
            (index + (e.key === "ArrowDown" ? 1 : -1) + commands.length) %
              commands.length,
          );
        return;
      }
      // The player lane is a slider, but it lets the deck keys through.
      if (
        e.target.closest(
          "input,select,textarea,[contenteditable=true],[role=slider]:not(.deck-lane),[role=combobox]",
        )
      )
        return;
      if (e.shiftKey) {
        if (e.repeat) return;
        const pad = /^Digit([1-8])$/.exec(e.code);
        if (pad && selected) {
          e.preventDefault();
          cueTools.deleteHot(selected, Number(pad[1]) - 1);
        } else if (e.code === "KeyQ") {
          e.preventDefault();
          const on = look.quantize === false;
          updateLook({ ...look, quantize: on });
          notify(on ? "Quantize is on." : "Quantize is off.");
        }
        return;
      }
      if (e.key === "Escape") {
        if (gridOpen) {
          setGridOpen(false);
          return;
        }
        if (drawer) return;
        if (basketOpen) setBasketOpen(false);
        else if (checks.length) setChecks([]);
        else if (panel) setPanel(false);
        return;
      }
      const node = document.querySelector(
        ".graph-node:hover,.set-record:hover,.flow-card:hover,canvas[data-track-id]:hover",
      );
      const focused = byId.get(
        e.target.closest("[data-track-id]")?.dataset.trackId,
      );
      const t = focused || byId.get(node?.dataset.trackId) || selected;
      const ids = checks.length ? checks : t ? [t.id] : [];
      if (["KeyJ", "KeyK", "ArrowDown", "ArrowUp"].includes(e.code)) {
        e.preventDefault();
        const dir = ["KeyJ", "ArrowDown"].includes(e.code) ? 1 : -1;
        const inspector =
          e.target.closest(".inspector") ||
          document.querySelector(".inspector:hover");
        const selector =
          drawer === "queue"
            ? ".queue-play"
            : basketOpen && !inspector
              ? ".basket-track"
              : inspector || (tab === "Matches" && panel)
                ? ".inspector .mini[data-track-id]"
                : page === "graph"
                  ? ".graph-node"
                  : page === "map"
                    ? ".explore-track-row"
                    : null;
        const options = selector
          ? Array.from(document.querySelectorAll(selector))
          : [];
        if (!options.length) {
          step(dir, preview || playing, false);
          return;
        }
        const i = options.findIndex(
          (el) => el === e.target || el.contains(e.target),
        );
        const next =
          options[
            i < 0
              ? dir > 0
                ? 0
                : options.length - 1
              : (i + dir + options.length) % options.length
          ];
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest", inline: "nearest" });
        if (next.matches(".graph-node,.explore-track-row")) next.click();
        if (preview) {
          if (drawer === "queue" && !customQueue)
            setQueueIds(queueTracks.map((track) => track.id));
          select(
            byId.get(next.closest("[data-track-id]").dataset.trackId),
            true,
          );
        }
        return;
      }
      if (e.repeat) return;
      if (e.code === "Space") {
        if (e.target.matches(".queue-play")) return;
        if (
          !node &&
          e.target.closest("button,a,summary") &&
          e.target.matches(":focus-visible") &&
          !focused
        )
          return;
        e.preventDefault();
        const graph =
          e.target.closest(".graph-node") || node?.closest(".graph-node");
        graph?.click();
        toggle(
          byId.get(graph?.dataset.trackId || node?.dataset.trackId) ||
            focused ||
            selected,
        );
      } else if (e.code === "KeyP") {
        setPreview(!preview);
        notify(preview ? "Preview off" : "Preview on");
      } else if (e.code === "KeyQ" && ids.length) queueNext(ids);
      else if (e.code === "KeyA" && ids.length) quickAdd(ids);
      else if (e.code === "KeyC" && t) inspect(t);
      else if (e.code === "KeyH" && t) edit(ids, { fav: !t.fav });
      else if (e.code === "KeyB" && ids.length) {
        addToBasket(ids);
        notify(
          ids.length === 1
            ? `Put ${byId.get(ids[0])?.title ?? "the track"} in the basket.`
            : `Put ${ids.length} tracks in the basket.`,
          basketOpen ? undefined : { label: "Show", run: () => setBasketOpen(true) },
        );
      }
      // Deck keys act on the track in the player, like the pads on a CDJ.
      else if (/^Digit[1-8]$/.test(e.code) && selected) {
        e.preventDefault();
        cueTools.pressHot(selected, Number(e.code.slice(5)) - 1);
      } else if (e.code === "KeyM" && selected) {
        e.preventDefault();
        cueTools.addMemory(selected);
      } else if (e.code === "KeyG" && selected) {
        e.preventDefault();
        setGridOpen(!gridOpen);
      }
    }
    window.addEventListener("contextmenu", context);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("contextmenu", context);
      window.removeEventListener("keydown", key);
    };
  });
  return (
    <>
      {commandMode && (
        <div
          className="studio-menu commands"
          role="listbox"
          aria-label="Commands"
        >
          {!search && (
            <strong>Search tracks · key:9A bpm:170-176 · &gt; commands</strong>
          )}
          {commands.map((command, i) => (
            <button
              role="option"
              key={command[0]}
              aria-selected={i === index}
              onClick={() => run(command)}
            >
              {command[0]}
            </button>
          ))}
          {!commands.length && <strong>No matching commands</strong>}
        </div>
      )}
      {menu && (
        <TrackMenu menu={menu} close={() => setMenu(null)} inspect={inspect} />
      )}
      {checks.length >= 2 && <BatchBar />}
    </>
  );
}
