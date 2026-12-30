import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  LibraryBig as Library,
  Heart,
  History,
  FolderOpen,
  ChartScatter,
  Waypoints as Network,
  ListMusic as Layers,
  Disc3,
  ListMusic,
} from "./brand/icons";
import {
  ChevronLeft,
  ChevronRight,
  X,
  Columns2,
  Table2,
  LayoutGrid,
  Rows4,
} from "lucide-react";
import { Button, shortcut } from "./common";

const icons = {
  all: Library,
  favorites: Heart,
  recent: History,
  collection: FolderOpen,
  map: ChartScatter,
  graph: Network,
  groups: Layers,
};
export function viewIcon(id, list) {
  return icons[id] || (list?.kind === "set" ? Disc3 : ListMusic);
}

const scrollPanes = [
  ".workspace .table",
  ".workspace .scroll",
  ".explore-track-list",
  ".workspace .sequence",
  ".inspector .details",
];
function saveScroll() {
  return scrollPanes.map(
    (selector) => document.querySelector(selector)?.scrollTop,
  );
}

// Navigation changes the view only. The transport, current audio and drawers stay mounted.
export function useShellNavigation({
  linear,
  page,
  nav,
  lists,
  navigate,
  snapshot,
  restore,
  modal,
  setModal,
}) {
  const [tabs, setTabs] = useState(["all"]);
  const [history, setHistory] = useState({ ids: ["all"], index: 0 });
  const cache = useRef(new Map());
  const pending = useRef(null);
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const dismiss = () => setPeek(false);
    const move = (e) => {
      if (!e.target.closest?.("#library-nav,.rail-edge")) dismiss();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("blur", dismiss);
    };
  }, [peek]);
  const labels = useMemo(() => {
    const labels = new Map(nav.map(([id, name]) => [id, { id, name }]));
    for (const list of lists) labels.set(list.id, list);
    return labels;
  }, [nav, lists]);
  const visible = tabs.filter((id) => labels.has(id));
  function open(id, index) {
    if (!id || id === page) return;
    cache.current.set(page, { ...snapshot, scroll: saveScroll() });
    const saved = linear && cache.current.get(id);
    navigate(id);
    if (saved) {
      restore(saved);
      pending.current = saved;
    }
    if (!visible.includes(id)) setTabs([...visible, id]);
    if (index != null) setHistory({ ...history, index });
    else {
      const ids = [...history.ids.slice(0, history.index + 1), id].slice(-80);
      setHistory({ ids, index: ids.length - 1 });
    }
    setPeek(false);
  }
  function go(id) {
    if (!linear || id === page) {
      setPeek(false);
      navigate(id);
      if (!linear) {
        setTabs([id]);
        setHistory({ ids: [id], index: 0 });
      }
      return;
    }
    open(id);
  }
  function direction(step) {
    let i = history.index + step;
    while (i >= 0 && i < history.ids.length) {
      const id = history.ids[i];
      if (id !== page && labels.has(id)) return i;
      i += step;
    }
    return null;
  }
  function move(step) {
    const i = direction(step);
    if (i !== null) open(history.ids[i], i);
  }
  function close(id) {
    const remaining = visible.filter((tab) => tab !== id);
    if (id === page) open(remaining[Math.max(0, visible.indexOf(id) - 1)]);
    cache.current.delete(id);
    setTabs(remaining);
  }
  useEffect(() => {
    if (!linear) return;
    // A newly created DJ set can arrive one render after its page id.
    if (!visible.includes(page) && labels.has(page))
      setTabs([...visible, page]);
  }, [page, lists, linear]);
  useEffect(() => {
    const saved = pending.current;
    pending.current = null;
    if (!saved) return;
    const frame = requestAnimationFrame(() => {
      scrollPanes.forEach((selector, i) => {
        const pane = document.querySelector(selector);
        if (pane && saved.scroll[i] != null) pane.scrollTop = saved.scroll[i];
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  useEffect(() => {
    function key(e) {
      if (!(e.ctrlKey || e.metaKey) || e.isComposing || e.defaultPrevented)
        return;
      const back = e.code === "BracketLeft" || e.key === "[";
      const forward = e.code === "BracketRight" || e.key === "]";
      const number = Number(/^Digit([1-9])$/.exec(e.code)?.[1] || e.key);
      if (modal) {
        if (back && modal.type === "settings") {
          e.preventDefault();
          setModal(null);
        }
        return;
      }
      if (e.code === "Comma" || e.key === ",") {
        e.preventDefault();
        setModal({ type: "settings" });
      } else if (back || forward) {
        e.preventDefault();
        move(back ? -1 : 1);
      } else if (number >= 1 && number <= 9 && visible[number - 1]) {
        e.preventDefault();
        open(visible[number - 1]);
      }
    }
    if (linear) window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return {
    go,
    open,
    close,
    page,
    visible,
    labels,
    peek,
    setPeek,
    move,
    back: direction(-1) !== null,
    forward: direction(1) !== null,
  };
}

export function HistoryButtons({ navigation: n }) {
  return (
    <>
      <Button
        icon={ChevronLeft}
        label="Back"
        title={"Back (" + shortcut("[") + ")"}
        disabled={!n.back}
        onClick={() => n.move(-1)}
      />
      <Button
        icon={ChevronRight}
        label="Forward"
        title={"Forward (" + shortcut("]") + ")"}
        disabled={!n.forward}
        onClick={() => n.move(1)}
      />
    </>
  );
}

export function TabStrip({ navigation: n }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    ref.current
      ?.querySelector("[aria-selected=true]")
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [n.page]);
  return (
    <div
      className="shell-tabs"
      role="tablist"
      aria-label="Open views"
      ref={ref}
      data-no-drag
    >
      {n.visible.map((id, i) => {
        const list = n.labels.get(id);
        const Icon = viewIcon(id, list);
        return (
          <div className="shell-tab" key={id}>
            <button
              role="tab"
              aria-selected={n.page === id}
              aria-label={list.name}
              title={list.name + (i < 9 ? " · " + shortcut(i + 1) : "")}
              onClick={() => n.open(id)}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
                e.preventDefault();
                const next =
                  (i + (e.key === "ArrowLeft" ? -1 : 1) + n.visible.length) %
                  n.visible.length;
                ref.current.querySelectorAll("[role=tab]")[next].focus();
                n.open(n.visible[next]);
              }}
            >
              <Icon size={14} />
              <span>{list.name}</span>
            </button>
            {n.visible.length > 1 && (
              <Button
                icon={X}
                size={12}
                label={"Close " + list.name + " tab"}
                onClick={() => n.close(id)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TableModes({ layout, split, choose }) {
  return (
    <div className="modes" role="group" aria-label="Library view">
      {[
        [Table2, "list", "Table"],
        [LayoutGrid, "grid", "Grid"],
        [Columns2, "split", "Split"],
        [Rows4, "dense", "Compact list"],
      ].map(([Icon, id, label]) => (
        <Button
          key={id}
          className="mode"
          label={label}
          icon={Icon}
          size={14}
          aria-pressed={(split ? "split" : layout) === id}
          onClick={() => choose(id)}
        />
      ))}
    </div>
  );
}
