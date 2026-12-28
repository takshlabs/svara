import { GitCommitHorizontal } from "lucide-react";
import { SelectMenu } from "./select-menu";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Heart, Pause, Play, Plus, Search, SlidersHorizontal, X } from "./brand/icons";

import { Art } from "./art";
import { BasketButton, Button, KeyTag, dragTracks, useApp } from "./common";
import { onePerSong } from "./copies.mjs";
import { describe, match } from "./music.mjs";
import { relevance } from "./track-search.mjs";

const pageSize = 30;
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function artistCredit(artist) {
  const credits = Array.isArray(artist) ? artist : [artist];
  const unique = new Map();
  for (const credit of credits) {
    if (typeof credit !== "string") continue;
    for (const name of credit.split(",")) {
      const trimmed = name.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !unique.has(key)) unique.set(key, trimmed);
    }
  }
  return [...unique.values()].join(", ");
}

function PickRow({ track, score, before, adding, add }) {
  const { playing, selected, toggle, setModal } = useApp();
  const active = playing && selected?.id === track.id;
  const filename = track.path?.split(/[\\/]/).at(-1);
  const artist = artistCredit(track.artist);
  return (
    <div
      className="set-pick" data-track-id={track.id}
      draggable
      onDragStart={(e) => dragTracks(e, [track.id])}
    >
      <div className="pick-cover">
        <Art t={track} />
        <Button
          className="pick-audition"
          icon={active ? Pause : Play}
          size={14}
          label={(active ? "Pause " : "Play ") + track.title}
          onClick={() => toggle(track)}
        />
      </div>
      <div
        className="pick-meta"
        title={[track.title, artist, filename].filter(Boolean).join("\n")}
      >
        <strong>{track.title}</strong>
        <small>{artist || "Unknown artist"}</small>
        <span>
          {track.bpm || "—"} BPM <KeyTag t={track} />
          {score != null && <b title="Transition match out of 100">{score}%</b>}
        </span>
      </div>
      {before && (
        <Button
          className="pick-transition"
          icon={GitCommitHorizontal}
          size={15}
          label={"Preview transition to " + track.title}
          title={describe(before, track)}
          onClick={() => setModal({ type: "preview", a: before, b: track })}
        />
      )}
      <BasketButton t={track} size={15} />
      <Button
        className="pick-add"
        icon={Plus}
        label={"Add " + track.title}
        disabled={adding}
        onClick={() => add(track.id)}
      />
    </div>
  );
}

export function TrackPicker({
  title,
  ids,
  before,
  after,
  target,
  add,
  close,
  contextKey,
}) {
  const {
    tracks,
    songOf,
    trackIndex,
    terms,
    query,
    search,
    setSearch,
    filters,
    setFilters,
    pickerField,
    setModal,
    notify,
  } = useApp();
  const [favorites, setFavorites] = useState(false);
  const [sortChoice, setSort] = useState("auto");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const pending = useRef(false);
  const results = useRef(null);
  const hasFit = !!(before || after || target);
  const sort =
    sortChoice === "auto"
      ? terms.length
        ? "relevance"
        : hasFit
          ? "match"
          : "title"
      : sortChoice === "match" && !hasFit
        ? "title"
        : sortChoice;
  const available = useMemo(() => {
    const used = new Set(ids);
    return tracks.filter((t) => !used.has(t.id));
  }, [tracks, ids]);
  const ranked = useMemo(
    () =>
      available
        .filter((track) => (!favorites || track.fav) && query(track))
        .map((track) => {
          const a = before ? match(before, track).score : null;
          const b = after ? match(track, after).score : null;
          const score =
            a != null && b != null ? Math.round((a + b) / 2) : (a ?? b);
          return {
            track,
            score,
            fit:
              (score ?? 50) -
              (target ? Math.abs(track.energy - target) * 10 : 0),
            relevance:
              sort === "relevance"
                ? relevance(trackIndex.get(track.id), terms)
                : 0,
          };
        })
        .sort(
          (a, b) =>
            (sort === "relevance"
              ? b.relevance - a.relevance
              : sort === "match"
                ? b.fit - a.fit
                : sort === "recent"
                  ? (b.track.added || 0) - (a.track.added || 0)
                  : sort === "bpm"
                    ? (a.track.bpm || Infinity) - (b.track.bpm || Infinity)
                    : sort === "artist"
                      ? collator.compare(
                          a.track.artist || "",
                          b.track.artist || "",
                        )
                      : 0) ||
            collator.compare(a.track.title, b.track.title) ||
            collator.compare(a.track.artist || "", b.track.artist || "") ||
            a.track.id.localeCompare(b.track.id),
        ),
    [
      available,
      favorites,
      query,
      before,
      after,
      target,
      sort,
      trackIndex,
      terms,
    ],
  );
  // Suggestions show each song once and leave out songs already here. A search or
  // another order still lists every copy, so a particular one can be found.
  const choices = useMemo(
    () =>
      sort === "match"
        ? onePerSong(
            ranked,
            songOf,
            [...ids, before?.id, after?.id].filter(Boolean),
            (c) => c.track.id,
          )
        : ranked,
    [ranked, sort, songOf, ids, before?.id, after?.id],
  );
  useLayoutEffect(() => {
    setPage(1);
    if (results.current) results.current.scrollTop = 0;
  }, [
    search,
    filters,
    favorites,
    sortChoice,
    before?.id,
    after?.id,
    target,
    contextKey,
  ]);
  const count = Math.min(page * pageSize, choices.length);
  const filterCount = Object.keys(filters).length;
  function clearSearch() {
    setSearch("");
    pickerField.current?.focus({ preventScroll: true });
  }
  async function pick(id) {
    if (pending.current) return;
    const field = pickerField.current;
    const value = field?.value;
    pending.current = true;
    setAdding(true);
    try {
      if ((await add(id)) === false) return;
      if (field === pickerField.current && field?.value === value)
        clearSearch();
    } catch (error) {
      notify(error.message);
    } finally {
      pending.current = false;
      setAdding(false);
    }
  }
  return (
    <aside
      className={"track-picker " + (close ? "set-picks" : "suggestions")}
      aria-label="Track picker"
    >
      <div className="pick-header">
        <div className="pick-title">
          <strong>{title}</strong>
          {close && <Button icon={X} label="Close tracks" onClick={close} />}
        </div>
        {(before || after) && (
          <p
            className="pick-context"
            title={
              after && before
                ? `${before.title} → ${after.title}`
                : before?.title || after?.title
            }
          >
            {before && after
              ? `${before.title} → ${after.title}`
              : before
                ? `After ${before.title}`
                : `Before ${after.title}`}
          </p>
        )}
        <div className="pick-search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={pickerField}
            type="search"
            aria-label="Find a track to add"
            placeholder="Track, artist, BPM, key…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && search) {
                event.preventDefault();
                clearSearch();
              }
            }}
          />
          {search && (
            <Button
              icon={X}
              size={14}
              label="Clear track search"
              onClick={clearSearch}
            />
          )}
        </div>
        <div className="pick-controls">
          <Button
            icon={Heart}
            size={15}
            label="Favorites only"
            aria-pressed={favorites}
            onClick={() => setFavorites(!favorites)}
          />
          <Button
            icon={SlidersHorizontal}
            size={15}
            label={
              filterCount
                ? `Track picker filters (${filterCount})`
                : "Track picker filters"
            }
            onClick={() => setModal({ type: "filters" })}
          >
            {filterCount || "Filters"}
          </Button>
          <SelectMenu
            value={sortChoice}
            aria-label="Sort tracks to add"
            onValueChange={(value) => setSort(value)}
          >
            <option value="auto">
              {terms.length
                ? "Relevance"
                : hasFit
                  ? target
                    ? "Best fit"
                    : "Best transition"
                  : "Title A–Z"}{" "}
              (auto)
            </option>
            {hasFit && (
              <option value="match">
                {target ? "Best fit" : "Best transition"}
              </option>
            )}
            <option value="title">Title A–Z</option>
            <option value="artist">Artist A–Z</option>
            <option value="recent">Recently added</option>
            <option value="bpm">BPM: low to high</option>
          </SelectMenu>
        </div>
        <div className="pick-status" role="status">
          Showing {count.toLocaleString()} of {choices.length.toLocaleString()}{" "}
          eligible tracks
        </div>
      </div>
      <div className="pick-list" ref={results}>
        {choices.slice(0, count).map(({ track, score }) => (
          <PickRow
            key={track.id}
            track={track}
            score={score}
            before={before}
            add={pick}
            adding={adding}
          />
        ))}
        {!choices.length && (
          <div className="pick-empty">
            <p>
              {!tracks.length
                ? "Import music to start adding tracks."
                : !available.length
                  ? "All library tracks are already in this list."
                  : terms.length
                    ? "No tracks match this search."
                    : "No eligible tracks with these filters."}
            </p>
            {!!available.length && (favorites || filterCount > 0) && (
              <Button
                onClick={() => {
                  setFavorites(false);
                  setFilters({});
                }}
              >
                Reset track filters
              </Button>
            )}
            {!tracks.length && (
              <Button onClick={() => setModal({ type: "import" })}>
                Import music
              </Button>
            )}
          </div>
        )}
        {choices.length > count && (
          <Button
            className="pick-more"
            onClick={(event) => {
              const keyboard = event.detail === 0;
              setPage(page + 1);
              if (keyboard)
                requestAnimationFrame(() =>
                  results.current
                    ?.querySelectorAll(".pick-add")
                    [count]?.focus(),
                );
            }}
          >
            Show more tracks
          </Button>
        )}
      </div>
    </aside>
  );
}
