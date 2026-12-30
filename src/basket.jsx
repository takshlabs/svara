import { useEffect, useMemo, useRef, useState } from "react";
import {
  CornerDownRight,
  ListPlus,
  Layers,
  Trash2,
} from "lucide-react";
import { Pause, Play, X } from "./brand/icons";
import { Art } from "./art";
import {
  Button,
  KeyTag,
  dragTracks,
  droppedTracks,
  hasTracks,
  noteDrop,
  useApp,
} from "./common";
import { MatchRulesSwitch, useNextOrder } from "./match-rules";

// Drop tracks here to put them in the basket.
export function useBasketDrop() {
  const { addToBasket } = useApp();
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e) => {
        if (!hasTracks(e)) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(false);
      },
      onDrop: (e) => {
        setOver(false);
        const ids = droppedTracks(e);
        if (!ids.length) return;
        e.preventDefault();
        noteDrop("basket");
        addToBasket(ids);
      },
    },
  };
}

export function BasketToggle({ open, setOpen }) {
  const { basket } = useApp();
  const { over, props } = useBasketDrop();
  return (
    <Button
      icon={Layers}
      label={
        `${open ? "Close" : "Open"} basket, ` +
        `${basket.length} ${basket.length === 1 ? "track" : "tracks"}`
      }
      className={"basket-toggle" + (over ? " over" : "")}
      data-drop-zone="basket"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      {...props}
    >
      <b>{basket.length}</b>
    </Button>
  );
}

export function BasketTray({ close }) {
  const {
    basket,
    byId,
    list,
    selected,
    playing,
    select,
    toggle,
    removeFromBasket,
    setModal,
    flowNext,
    addNext,
    dragCount,
  } = useApp();
  const { over, props } = useBasketDrop();
  const [picks, setPicks] = useState([]);
  const anchor = useRef(null);
  const kept = useMemo(
    () => basket.map((id) => byId.get(id)).filter(Boolean),
    [basket, byId],
  );
  // With one card selected in a flow, the best next tracks come first.
  const before = list?.flow && byId.get(flowNext);
  const tracks = useNextOrder(before, kept, !!list?.flow);
  const shelf = useRef(null);
  useEffect(() => {
    if (before) shelf.current?.scrollTo(0, 0);
  }, [before?.id]);
  const picked = picks.filter((id) => basket.includes(id));
  // Tracks already placed in the set or playlist that is open.
  const used = useMemo(
    () =>
      new Set(
        list?.flow
          ? list.flow.nodes.map((n) => n.id)
          : list && !list.origin && list.chapters.flatMap((c) => c.ids),
      ),
    [list],
  );
  const ids = picked.length ? picked : tracks.map((t) => t.id);
  function choose(e, i, t) {
    if (e.shiftKey && anchor.current !== null) {
      const [from, to] = [anchor.current, i].sort((a, b) => a - b);
      setPicks([
        ...new Set([...picked, ...tracks.slice(from, to + 1).map((x) => x.id)]),
      ]);
      return;
    }
    anchor.current = i;
    if (e.ctrlKey || e.metaKey)
      setPicks(
        picked.includes(t.id)
          ? picked.filter((id) => id !== t.id)
          : picked.concat(t.id),
      );
    else {
      setPicks([]);
      select(t);
    }
  }
  return (
    <section
      className={"basket" + (over ? " over" : "")}
      aria-label="Basket"
      data-drop-zone="basket"
      {...props}
    >
      <header>
        <h2>Basket</h2>
        <small role="status">
          {picked.length
            ? `${picked.length} of ${tracks.length} selected`
            : `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`}
        </small>
        {before && tracks.length > 0 && (
          <>
            <span className="basket-order" title={before.title}>
              Best first after <b>{before.title}</b>
            </span>
            <MatchRulesSwitch />
          </>
        )}
        <span className="spacer" />
        {picked.length > 0 && (
          <Button
            icon={X}
            label="Clear selection"
            onClick={() => setPicks([])}
          />
        )}
        <Button
          icon={ListPlus}
          disabled={!tracks.length}
          onClick={(e) => setModal({ type: "add", anchor: e.currentTarget, ids })}
        >
          Add to
        </Button>
        <Button
          icon={Trash2}
          label={picked.length ? "Remove selected from basket" : "Empty basket"}
          disabled={!tracks.length}
          onClick={() =>
            picked.length
              ? removeFromBasket(picked)
              : setModal({
                  type: "confirm",
                  title: "Empty the basket?",
                  msg: "The tracks stay in your library and sets.",
                  run: () => removeFromBasket(ids),
                })
          }
        />
        <Button icon={X} label="Close basket" onClick={close} />
      </header>
      {tracks.length ? (
        <ul ref={shelf}>
          {tracks.map((t, i) => {
            const active = playing && selected?.id === t.id;
            const on = picked.includes(t.id);
            return (
              <li
                key={t.id} data-track-id={t.id}
                className={
                  (on ? "picked " : "") + (used.has(t.id) ? "used" : "")
                }
                draggable
                onDragStart={(e) => dragTracks(e, on ? picked : [t.id])}
              >
                <div className="basket-cover">
                  <Art t={t} />
                  <Button
                    icon={active ? Pause : Play}
                    size={14}
                    label={(active ? "Pause " : "Play ") + t.title}
                    onClick={() => toggle(t)}
                  />
                </div>
                <button
                  className="basket-track"
                  type="button"
                  aria-pressed={on}
                  title={`${t.title}\n${t.artist}\nCtrl- or Shift-click to select several`}
                  onClick={(e) => choose(e, i, t)}
                >
                  <strong>{t.title}</strong>
                  <small>{t.artist || "Unknown artist"}</small>
                  <span>
                    {t.bpm || "—"} BPM <KeyTag t={t} />
                    {used.has(t.id) && <em>Used</em>}
                  </span>
                </button>
                {before && (
                  <Button
                    icon={CornerDownRight}
                    size={14}
                    className="basket-next"
                    label={`Add ${t.title} after ${before.title}`}
                    onClick={() => addNext.current?.(t.id)}
                  />
                )}
                <Button
                  icon={X}
                  size={13}
                  label={`Remove ${t.title} from basket`}
                  onClick={() => removeFromBasket([t.id])}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <p>
          {dragCount
            ? `Drop here to keep ${dragCount === 1 ? "the track" : dragCount + " tracks"} for later.`
            : "Drag tracks here, or use the basket button on any track."}
        </p>
      )}
    </section>
  );
}
