import { createContext, useContext, useLayoutEffect, useId, useRef } from "react";
import {
  Music2,
  Layers,
} from "lucide-react";
import {
  Heart,
  X,
} from "./brand/icons";
import { Art } from "./art";
import { note } from "./music.mjs";
// Shortcut label for the platform's command key. Handlers accept both Ctrl and ⌘.
export const modKey = /Mac|iPhone|iPad/i.test(
  navigator.userAgentData?.platform ?? navigator.platform,
)
  ? "⌘"
  : "Ctrl";
export const shortcut = (key) => (modKey === "⌘" ? "⌘" : "Ctrl+") + key;
export const revealLabel =
  modKey === "⌘" ? "Reveal in Finder" : "Show in File Explorer";
export const Context = createContext(null);
export const useApp = () => useContext(Context);
export async function api(path, data = {}, signal) {
  const picker = window.webkit?.messageHandlers?.pick;
  if (path === "pick" && picker) {
    const result = await picker.postMessage(data.mode);
    if (result.error) throw Error(result.error);
    return result;
  }
  let res;
  try {
    res = await fetch("/" + path, {
      method: "POST",
      headers: { "X-Taal": "1" },
      body: data instanceof File ? data : JSON.stringify(data),
      signal,
    });
  } catch (error) {
    // Callers distinguish timeouts and cancellation by name.
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw error;
    throw Error("Srāva is not responding. Try again.");
  }
  // Empty or non-JSON bodies (a stopped service, a destroyed stream) must not surface parser errors.
  const text = await res.text().catch(() => "");
  let result = null;
  try {
    result = text ? JSON.parse(text) : null;
  } catch {}
  if (res.status === 402 && result?.code === "plan") window.dispatchEvent(new Event("svara:plan"));
  if (!res.ok)
    throw Error(
      (typeof result?.error === "string" && result.error) ||
        `Srāva could not finish this request (${res.status}). Try again.`,
    );
  if (result === null) throw Error("Srāva sent an unreadable reply. Try again.");
  return result;
}
// Canvas drawing uses six-digit palette values with optional alpha suffixes.
// Reading computed style forces a style pass, so the palette is cached until the root's theme attributes change.
let palette = null;
if (typeof MutationObserver !== "undefined")
  new MutationObserver(() => (palette = null)).observe(document.documentElement, {
    // Skip data-drag, which changes on every drag and does not affect colours.
    attributeFilter: ["data-style", "data-font", "data-polarity", "data-ui-shell", "style"],
  });
matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => (palette = null));
export function canvasPalette() {
  return (palette ??= readPalette());
}
function readPalette() {
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue("--" + name).trim();
  return {
    accent: token("accent"),
    secondary: token("secondary"),
    success: token("success"),
    warning: token("warning"),
    ink: token("white"),
    font: css.fontFamily,
  };
}
export const time = (n) =>
  Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
export const total = (tracks) => {
  const s = tracks.reduce((a, t) => a + t.duration, 0);
  return s > 0 && s < 60
    ? Math.floor(s) + " sec"
    : (s >= 3600 ? Math.floor(s / 3600) + " hr " : "") +
        Math.floor((s % 3600) / 60) +
        " min";
};
export function Button({
  icon: Icon,
  label,
  children,
  className = "",
  size = children ? 14 : 17,
  ...props
}) {
  return (
    <button
      title={label}
      aria-label={label}
      type="button"
      {...props}
      className={(children ? "btn " : "icon ") + className}
    >
      {Icon && <i className="button-icon" aria-hidden="true"><Icon size={size} /></i>}
      {children}
    </button>
  );
}
export function Fav({ t }) {
  const { edit } = useApp();
  return (
    <Button
      icon={Heart}
      label={t.fav ? "Remove from favorites" : "Add to favorites"}
      className={t.fav ? "fav" : ""}
      onClick={(e) => {
        e.stopPropagation();
        edit([t.id], { fav: !t.fav });
      }}
    />
  );
}
// Keep the local payload available even when WebKit hides custom data types.
let trackDrag = null;
let dropTarget = null;
function markInsertion(row, edge) {
  if (!row) return;
  if (edge) row.setAttribute("data-drop-edge", edge);
  else row.removeAttribute("data-drop-edge");
}
function highlightDrop(target, edge) {
  if (target === dropTarget) return;
  dropTarget?.removeAttribute("data-track-drop-active");
  markInsertion(dropTarget, null);
  dropTarget = target;
  dropTarget?.setAttribute("data-track-drop-active", "");
  markInsertion(target, edge);
}
function endTrackDrag() {
  if (!trackDrag) return;
  const { zone } = trackDrag;
  trackDrag = null;
  highlightDrop(null);
  delete document.documentElement.dataset.drag;
  window.dispatchEvent(new CustomEvent("srava-drag", { detail: { active: false, zone } }));
}
window.addEventListener("dragstart", endTrackDrag, true);
window.addEventListener("dragend", endTrackDrag, true);
window.addEventListener("dragover", (event) => {
  if (!trackDrag) return;
  const zone = event.defaultPrevented ? event.target.closest?.("[data-drop-zone]") : null;
  if (!zone) { highlightDrop(null); return; }
  const sequence = trackDrag.sequence;
  const row = event.target.closest?.("[data-reorder-index]");
  if (!sequence || !row || zone.dataset.reorderList !== sequence.scope) { highlightDrop(zone); return; }
  if (!sequence.ids.includes(row.dataset.trackId))
    highlightDrop(row, Number(row.dataset.reorderIndex) > sequence.index ? "after" : "before");
  else highlightDrop(null);
});
window.addEventListener("drop", () => {
  const current = trackDrag;
  if (current) setTimeout(() => { if (trackDrag === current) endTrackDrag(); });
}, true);
window.addEventListener("mousemove", (event) => { if (!event.buttons) endTrackDrag(); }, true);
window.addEventListener("blur", endTrackDrag);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && trackDrag) {
    event.preventDefault();
    endTrackDrag();
  }
}, true);
document.addEventListener("visibilitychange", () => { if (document.hidden) endTrackDrag(); });

export function dragTracks(event, ids, sequence = null) {
  if (!ids.length || event.target !== event.currentTarget && event.target.closest?.("button, a, input, select, textarea")) {
    event.preventDefault();
    return;
  }
  event.dataTransfer.setData("track", ids[0]);
  event.dataTransfer.effectAllowed = sequence ? "copyMove" : "copy";
  if (ids.length > 1 && event.dataTransfer.setDragImage) {
    const ghost = document.createElement("div");
    ghost.className = "batch-drag-image";
    ghost.textContent = ids.length + " tracks";
    document.body.append(ghost);
    event.dataTransfer.setDragImage(ghost, 16, 16);
    setTimeout(() => ghost.remove());
  }
  const from = sequence ? "sequence" : event.target.closest?.("[data-drop-zone]")?.dataset.dropZone;
  const current = { ids: [...ids], zone: null, sequence };
  trackDrag = current;
  // Keep the native drag image clear while the app highlights valid destinations.
  requestAnimationFrame(() => {
    if (trackDrag !== current) return;
    document.documentElement.dataset.drag = "tracks";
    window.dispatchEvent(new CustomEvent("srava-drag", { detail: { active: true, ids: current.ids, from } }));
  });
}
export function noteDrop(zone) {
  if (trackDrag) trackDrag.zone = zone;
}
export const droppedTracks = (event) =>
  event.dataTransfer.types.includes("Files") ? [] : trackDrag?.ids ?? [];
export const hasTracks = (event) => droppedTracks(event).length > 0;
export const sequenceFrom = (list, chapter) => {
  const source = trackDrag?.sequence;
  return source?.list === list && source.chapter === chapter ? source : null;
};

// Native HTML drag is for mouse and trackpad. A touch grip limits pointer capture
// to the grip, so a finger can still scroll the rest of the list.
export function useTouchReorder(move) {
  const gesture = useRef(null);
  const target = (event, current) => {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-reorder-index]");
    return row?.closest("[data-reorder-list]") === current.list ? row : null;
  };
  const clear = () => {
    gesture.current?.over?.removeAttribute("data-track-drop-active");
    markInsertion(gesture.current?.over, null);
    gesture.current = null;
  };
  useLayoutEffect(() => clear, []);
  return {
    onPointerDown(event) {
      if (!event.isPrimary || event.pointerType === "mouse") return;
      const row = event.currentTarget.closest("[data-reorder-index]");
      gesture.current = {
        id: event.pointerId,
        from: Number(row.dataset.reorderIndex),
        list: row.closest("[data-reorder-list]"),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event) {
      const current = gesture.current;
      if (current?.id !== event.pointerId) return;
      const over = target(event, current);
      if (over !== current.over) {
        current.over?.removeAttribute("data-track-drop-active");
        markInsertion(current.over, null);
        current.over = over;
        over?.setAttribute("data-track-drop-active", "");
        markInsertion(over, Number(over?.dataset.reorderIndex) > current.from ? "after" : "before");
      }
    },
    onPointerUp(event) {
      const current = gesture.current;
      if (current?.id !== event.pointerId) return;
      const over = target(event, current);
      clear();
      if (over) move(current.from, Number(over.dataset.reorderIndex));
    },
    onLostPointerCapture: clear,
    onPointerCancel: clear,
  };
}
export function FilterPills() {
  const { filters, setFilters, finder } = useApp();
  return (
    <div className={finder ? "finder-filters" : "pills"}>
      {Object.entries(filters).map(([name, value]) => {
        const label = {
          minBpm: "Min BPM",
          maxBpm: "Max BPM",
          minEnergy: "Min energy",
          maxEnergy: "Max energy",
          minDance: "Min dance",
          bpmSource: "Tempo source",
          noGrid: "No beat grid",
          compatible: "Compatible keys",
        }[name] || name;
        const text = label + (value === "on" ? "" : " " + value);
        return (
          <button
            key={name}
            title={"Remove " + name}
            aria-label={"Remove " + text}
            onClick={() => setFilters(old => {
              const next = { ...old };
              delete next[name];
              if (name === "key") delete next.compatible;
              return next;
            })}
          >
            <span>{text}</span> <X size={12} />
          </button>
        );
      })}
    </div>
  );
}
export function BasketButton({ t, size }) {
  const { basketIds, addToBasket, removeFromBasket, notify, finder } = useApp();
  const inside = basketIds.has(t.id);
  return (
    <Button
      icon={Layers}
      size={size}
      className="basket-add"
      label={inside ? `Take ${t.title} out of basket` : `Put ${t.title} in basket`}
      aria-pressed={inside}
      onClick={(e) => {
        e.stopPropagation();
        (inside ? removeFromBasket : addToBasket)([t.id]);
        if (inside && finder) {
          notify("Removed from basket.", {
            label: "Undo",
            run: () => { addToBasket([t.id]); notify("Restored to basket."); },
          });
        }
      }}
    />
  );
}
export function KeyTag({ t }) {
  return (
    <span className="key" title={note(t.key)}>
      {t.key || "—"}
    </span>
  );
}
export function Track({ t, children, truncationTooltip = false, showArtwork = true, artist = t.artist }) {
  return (
    <>
      {showArtwork && <Art t={t} />}
      <div className="names">
        <strong dir="auto" data-truncate={truncationTooltip || undefined} title={truncationTooltip ? undefined : t.title}>{t.title}</strong>
        <small dir="auto" data-truncate={truncationTooltip || undefined} title={truncationTooltip ? undefined : artist}>{t.offline ? "Audio offline · " : t.away && "Not on this device · "}{artist}</small>
      </div>
      {children}
    </>
  );
}
export function Modal({ title, children, wide = false, error }) {
  const { setModal, modal, look } = useApp();
  const anchor = ["srava", "srava-light"].includes(look.style) && modal?.anchor;
  const ref = useRef();
  const pressed = useRef(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    // Preserve the native focus trap, Escape and backdrop dismissal.
    function place() {
      if (!anchor?.isConnected) return;
      const box = anchor.getBoundingClientRect();
      const below = innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < dialog.scrollHeight && above > below;
      dialog.style.maxHeight = Math.max(100, up ? above : below) + "px";
      dialog.style.left = Math.max(8, Math.min(innerWidth - 8, box.right) - dialog.offsetWidth) + "px";
      dialog.style.top = (up ? box.top - dialog.offsetHeight - 4 : box.bottom + 4) + "px";
    }
    const resize = new ResizeObserver(place);
    if (anchor?.isConnected) {
      dialog.dataset.anchored = "";
      place();
      resize.observe(dialog);
      window.addEventListener("resize", place);
    }
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", place);
      dialog.close();
    };
  }, [anchor]);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      aria-labelledby={heading}
      onCancel={() => setModal(null)}
      onPointerDown={(e) => {
        pressed.current = e.target;
      }}
      onClick={(e) => {
        // A text selection that starts in a field and ends on the backdrop is not a dismissal.
        const backdrop = e.target === ref.current && pressed.current === ref.current;
        pressed.current = null;
        if (backdrop) setModal(null);
      }}
    >
      <section>
        <header>
          <h2 id={heading}>{title}</h2>
          <Button label="Close" icon={X} onClick={() => setModal(null)} />
        </header>
        {error && <p role="alert">{error}</p>}
        {children}
      </section>
    </dialog>
  );
}
export function Empty({ children }) {
  return (
    <div className="empty">
      <Music2 size={26} />
      {children}
    </div>
  );
}
