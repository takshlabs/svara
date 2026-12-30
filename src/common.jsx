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
  new MutationObserver(() => (palette = null)).observe(document.documentElement, { attributes: true });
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
// The ids being dragged are held here, not only in the drag data: some WebKit
// builds drop custom drag types.
let dragging = [];
const endDrag = () => (dragging = []);
window.addEventListener("dragstart", endDrag, true);
window.addEventListener("dragend", endDrag);
window.addEventListener("drop", endDrag);
// Drag focus: while tracks move, <html data-drag="tracks"> lets the places that take them stand out (ux.css),
// and a "srava-drag" event tells the app when a drag starts and ends, and where the tracks went.
let drag = null;
function endTrackDrag() {
  if (!drag) return;
  const { zone } = drag;
  drag.ended = true;
  drag = null;
  if (document.documentElement.dataset.drag !== "tracks") return;
  delete document.documentElement.dataset.drag;
  window.dispatchEvent(new CustomEvent("srava-drag", { detail: { active: false, zone } }));
}
if (typeof window !== "undefined") {
  window.addEventListener("dragend", endTrackDrag, true);
  // After the drop handlers, in case the dragged row left the page during the drag and gets no dragend.
  window.addEventListener("drop", () => setTimeout(endTrackDrag), true);
  window.addEventListener("mousemove", (e) => e.buttons || endTrackDrag(), true);
}
export function dragTracks(e, ids) {
  dragging = ids;
  e.dataTransfer.setData("track", ids[0]);
  const current = { ids, zone: null, ended: false };
  drag = current;
  // After the browser takes the drag image, so the image keeps its full color.
  requestAnimationFrame(() => {
    if (current.ended) return;
    document.documentElement.dataset.drag = "tracks";
    window.dispatchEvent(
      new CustomEvent("srava-drag", {
        detail: { active: true, ids, from: e.target?.closest?.("[data-drop-zone]")?.dataset.dropZone },
      }),
    );
  });
}
// A drop target names itself, so the app knows where the tracks went.
export function noteDrop(zone) {
  if (drag) drag.zone = zone;
}
export const droppedTracks = (e) =>
  e.dataTransfer.types.includes("Files") ? [] : dragging;
export const hasTracks = (e) => droppedTracks(e).length > 0;
export function BasketButton({ t, size }) {
  const { basketIds, addToBasket, removeFromBasket } = useApp();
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
export function Track({ t, children, truncationTooltip = false }) {
  return (
    <>
      <Art t={t} />
      <div className="names">
        <strong dir="auto" data-truncate={truncationTooltip || undefined} title={truncationTooltip ? undefined : t.title}>{t.title}</strong>
        <small dir="auto" data-truncate={truncationTooltip || undefined} title={truncationTooltip ? undefined : t.artist}>{t.away && "Not on this device · "}{t.artist}</small>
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
