import { GitCommitHorizontal } from "lucide-react";
import { SelectMenu } from "./select-menu";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Heart, Pause, Play, Plus, Search, SlidersHorizontal, X } from "./brand/icons";

import { Art } from "./art";
import { BasketButton, Button, KeyTag, dragTracks, useApp } from "./common";
import { onePerSong } from "./copies.mjs";
import { describe, match } from "./music.mjs";
import { inScope, SetSearchHeader } from "./set-search";
import { useNextOrder } from "./match-rules";
import { learnedFork } from "./learn.mjs";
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

function comparePicks(sort, a, b) {
  switch (sort) {
    case "key":
      return collator.compare(a.track.key || "", b.track.key || "");
    case "relevance":
      return b.relevance - a.relevance;
    case "match":
      return b.fit - a.fit;
    case "recent":
      return (b.track.added || 0) - (a.track.added || 0);
    case "bpm":
      return (a.track.bpm || Infinity) - (b.track.bpm || Infinity);
    case "artist":
      return collator.compare(a.track.artist || "", b.track.artist || "");
    default:
      return 0;
  }
}

function PickRow({ track, score, before, adding, add }) {
  const { playing, selected, toggle, setModal, finder } = useApp();
  const mark = () => finder?.remember({ marked: track.id });
  const fit = finder && before && match(before, track);
  const shift = fit && fit.shift != null
    ? (fit.shift > 0 ? "+" : "") + +(100 * fit.shift).toFixed(1) + "%"
    : null;
  const unavailable = track.offline || track.away;
  const active = playing && selected?.id === track.id;
  const filename = track.path?.split(/[\\/]/).at(-1);
  const artist = artistCredit(track.artist);
  return (
    <div
      className="set-pick" data-track-id={track.id}
      data-marked={finder?.marked === track.id || undefined}
      draggable
      onDragStart={(e) => dragTracks(e, [track.id])}
    >
      <div className="pick-cover">
        <Art t={track} />
        <Button
          className="pick-audition"
          icon={active ? Pause : Play}
          size={14}
          disabled={!!finder && unavailable}
          label={(active ? "Pause " : "Play ") + track.title}
          onClick={() => { mark(); toggle(track); }}
        />
      </div>
      <div
        className="pick-meta"
        title={[track.title, artist, filename].filter(Boolean).join("\n")}
      >
        <strong>{track.title}</strong>
        <small>{unavailable && "Audio offline · "}{artist || "Unknown artist"}</small>
        <span>
          {track.bpm || "—"} BPM <KeyTag t={track} />
          {score != null && <b title="Transition match out of 100">{score}%</b>}
          {fit && <span className="match-reason">{fit.why}{shift && " · " + shift}</span>}
        </span>
      </div>
      {before && (
        <Button
          className="pick-transition"
          icon={finder ? Play : GitCommitHorizontal}
          size={15}
          disabled={!!finder && (unavailable || before.offline || before.away)}
          label={"Preview transition to " + track.title}
          title={"Preview transition · " + describe(before, track)}
          onClick={() => { mark(); setModal({ type: "preview", a: before, b: track }); }}
        >{finder && <span>Preview</span>}</Button>
      )}
      <BasketButton t={track} size={15} />
      <Button
        className="pick-add"
        icon={Plus}
        label={"Add " + track.title}
        disabled={adding}
        onClick={event => { if (!finder || event.detail < 2) add(track.id); }}
      >{finder && <span>Add</span>}</Button>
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
  hideFinder,
}) {
  const {
    tracks,
    library,
    finder,
    basketIds,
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
  const [localFavorites, setFavorites] = useState(false);
  const [localSort, setSort] = useState("auto");
  const [localPage, setPage] = useState(1);
  const favorites = finder?.favorites ?? localFavorites;
  const sortChoice = finder?.sort ?? localSort;
  const page = finder?.page ?? localPage;
  const scope = finder?.scope;
  const saved = finder?.saved;
  const [adding, setAdding] = useState(false);
  const pending = useRef(false);
  const results = useRef(null);
  const hasFit = !!(before || after || target);
  const sort = saved ? "basket" :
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
  const learned = Boolean(finder && sort === "match" && before &&
    library.matchRules?.fork === "learned" && learnedFork(library.matchRules.learned));
  const ordered = useNextOrder(before, available, learned);
  const ranked = useMemo(
    () =>
      ordered
        .filter(track => saved ? basketIds.has(track.id) :
          (!favorites || track.fav) && inScope(scope, before, track) && query(track))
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
            learned ? 0 : comparePicks(sort, a, b) ||
            collator.compare(a.track.title, b.track.title) ||
            collator.compare(a.track.artist || "", b.track.artist || "") ||
            a.track.id.localeCompare(b.track.id),
        ),
    [
      ordered,
      learned,
      saved,
      basketIds,
      scope,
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
    if (finder) {
      results.current.scrollTop = finder.position.current ?? 0;
      return;
    }
    setPage(1);
    if (results.current) results.current.scrollTop = 0;
  }, [
    finder?.position,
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
      if (!finder && field === pickerField.current && field?.value === value)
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
      {finder ? (
        <SetSearchHeader hasFit={hasFit} before={before} count={count} choices={choices.length}
          clearSearch={clearSearch} close={hideFinder} />
      ) : <div className="pick-header">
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
      </div>}
      <div className="pick-list" ref={results}
        onKeyDown={finder ? event => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const row = event.target.closest(".set-pick");
          if (!row) return;
          if (event.key === " " && event.target.closest("button")) event.stopPropagation();
          if (event.code === "KeyA" && !event.shiftKey) {
            event.stopPropagation();
            if (!event.repeat) row.querySelector(".pick-add")?.click();
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const down = event.key === "ArrowDown";
            const next = down ? row.nextElementSibling : row.previousElementSibling;
            const action = [...row.querySelectorAll("button")].indexOf(event.target);
            const target = next?.querySelectorAll("button")[action];
            if (target && !target.disabled) target.focus();
            else if (next) (next.querySelector("button:enabled") ?? next).focus();
            else if (!down) pickerField.current?.focus();
          }
        } : undefined}
        onScroll={finder ? event => { finder.position.current = event.currentTarget.scrollTop; } : undefined}>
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
                : saved
                  ? basketIds.size ? "All basket tracks are in the set." : "Use the basket button on a track to keep it here."
                : !available.length
                  ? "All library tracks are already in this list."
                  : terms.length
                    ? "No tracks match this search."
                    : "No eligible tracks with these filters."}
            </p>
            {finder && !saved && !!available.length && (search || favorites || filterCount || scope !== "all") ? (
              <Button onClick={finder.reset}>Clear search and filters</Button>
            ) : !finder && !!available.length && (favorites || filterCount > 0) && (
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
              if (finder) finder.remember({ page: page + 1 });
              else setPage(page + 1);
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
