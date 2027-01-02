import { createRef, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { Heart, Search, SlidersHorizontal, X } from "./brand/icons";
import { Art } from "./art";
import { Button, FilterPills, useApp } from "./common";
import { SelectMenu } from "./select-menu";
import { MatchRulesSwitch } from "./match-rules";
import { learnedFork } from "./learn.mjs";
import { tempoChange } from "./grid.mjs";

const searchHistoryLimit = 40;
const initial = {
  chapter: 0,
  afterId: null,
  search: "",
  filters: {},
  favorites: false,
  sort: "auto",
  scope: "all",
  page: 1,
  marked: null,
};

// Keep only search parameters and a scroll offset. Resolve tracks against the
// current library, even when the set has changed since the previous search.
export function useSetSearch(list) {
  const id = list?.id;
  const [sessions, setSessions] = useState(() => new Map());
  const typing = useRef(null);
  if (!id) return null;
  let session = sessions.get(id);
  if (!session) {
    // Capture the actual insertion point so Back still works after an add.
    const afterId = list.chapters[0]?.ids.at(-1);
    session = { past: [], current: { ...initial, afterId, position: createRef() }, future: [] };
    setSessions(new Map(sessions).set(id, session));
  }
  function update(change) {
    setSessions((old) => new Map(old).set(id, change(old.get(id) ?? session)));
  }
  // Group consecutive keystrokes into one search history entry.
  function visit(patch, edit = false) {
    const now = Date.now();
    const merge = edit && typing.current?.id === id && now - typing.current.at < 900;
    typing.current = edit ? { id, at: now } : null;
    update(({ past, current }) => ({
      past: merge ? past : [...past.slice(1 - searchHistoryLimit), current],
      current: { ...current, ...patch, page: 1, marked: null, position: createRef() },
      future: [],
    }));
  }
  function step(back) {
    typing.current = null;
    update((session) => {
      const { past, current, future } = session;
      if (!(back ? past : future).length) return session;
      return back
        ? { past: past.slice(0, -1), current: past.at(-1), future: [...future, current] }
        : { past: [...past, current], current: future.at(-1), future: future.slice(0, -1) };
    });
  }
  // The basket is a temporary view over a search. It does not consume a
  // history entry, and it can never replace the search underneath it.
  function toggleBasket() {
    update((s) => ({
      ...s,
      basket: s.basket ? null : { position: createRef(), page: 1, marked: null },
    }));
  }
  return {
    ...session.current,
    ...session.basket,
    visit,
    toggleBasket,
    saved: !!session.basket,
    remember: (patch) =>
      update((s) => {
        const key = s.basket ? "basket" : "current";
        return { ...s, [key]: { ...s[key], ...patch } };
      }),
    back: session.past.length ? () => step(true) : undefined,
    forward: session.future.length ? () => step(false) : undefined,
    endEdit: () => {
      typing.current = null;
    },
    reset: () => visit({ search: "", scope: "all", filters: {}, favorites: false }),
  };
}

export function inScope(scope, before, track) {
  if (!before) return true;
  if (scope === "key") return !!before.key && before.key === track.key;
  if (scope === "energy") return track.energy > before.energy;
  if (scope === "tempo") {
    const { factor, shift } = tempoChange(before.bpm, track.bpm);
    return factor !== 1 && shift != null && Math.abs(shift) <= 0.06;
  }
  return true;
}

export function SetSearchHeader({ before, count, choices, clearSearch, close, hasFit }) {
  const { finder, pickerField, setModal, library, byId, list, basketIds, terms } = useApp();
  const { search, filters, favorites, sort, scope, visit, back, forward } = finder;
  const chapter = list.chapters[Math.min(finder.chapter, list.chapters.length - 1)];
  const filterCount = Object.keys(filters).length;
  const { saved, toggleBasket } = finder;
  const learned = learnedFork(library.matchRules?.learned);
  return (
    <div className="pick-header">
      <div className="pick-title">
        <Button className="finder-return" icon={ChevronLeft} onClick={close}>
          Set
        </Button>
        <strong>Find tracks</strong>
        <Button icon={ChevronLeft} label="Previous search" onClick={back} disabled={saved || !back} />
        <Button icon={ChevronRight} label="Next search" onClick={forward} disabled={saved || !forward} />
        <Button icon={Layers} label="Show basket tracks" aria-pressed={saved} onClick={toggleBasket}>
          Basket {basketIds.size}
        </Button>
        <Button className="finder-close" icon={X} label="Close track search" onClick={close} />
      </div>
      <div className="search-reference" title={before?.title}>
        {before && <Art t={before} />}
        <div>
          <small>
            {before ? "Insert after" : "Add to"} · {chapter.name}
          </small>
          {chapter.ids.length ? (
            <SelectMenu
              aria-label="Insert after"
              value={before?.id}
              onValueChange={(afterId) => visit({ afterId })}
            >
              {chapter.ids.map((id, i) => (
                <option key={id} value={id}>
                  {i + 1}. {byId.get(id)?.title || "Missing track"}
                </option>
              ))}
            </SelectMenu>
          ) : (
            <strong>{before?.title || "Start of chapter"}</strong>
          )}
        </div>
        {before && (
          <span>
            {before.bpm || "—"} BPM · {before.key || "—"}
          </span>
        )}
      </div>
      {!saved && (
        <>
          <div className="finder-tools">
            <div className="pick-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={pickerField}
                type="search"
                aria-label="Find a track to add"
                placeholder="Track, artist, BPM, key…"
                value={search}
                onChange={(event) => visit({ search: event.target.value }, true)}
                onBlur={finder.endEdit}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown" && !search.startsWith(">")) {
                    event.preventDefault();
                    event.currentTarget
                      .closest(".track-picker")
                      .querySelector(".pick-audition")
                      ?.focus();
                  }
                  if (event.key === "Escape" && !search.startsWith(">")) {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
              {search && <Button icon={X} size={14} label="Clear track search" onClick={clearSearch} />}
            </div>
            <Button
              icon={Heart}
              label="Favorites only"
              aria-pressed={favorites}
              onClick={() => visit({ favorites: !favorites })}
            />
            <Button
              icon={SlidersHorizontal}
              label={filterCount ? "Track picker filters (" + filterCount + ")" : "Track picker filters"}
              aria-pressed={!!filterCount}
              onClick={() => setModal({ type: "filters" })}
            >
              Filters{filterCount ? " · " + filterCount : ""}
            </Button>
          </div>
          {!!filterCount && <FilterPills />}
          {before && (
            <div className="finder-scopes" role="group" aria-label="Filter matches">
              {[
                ["all", "All"],
                ["key", "Same key"],
                ["energy", "Higher energy"],
                ["tempo", "½ / 2× BPM"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scope === id}
                  onClick={() => scope !== id && visit({ scope: id })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div className="finder-summary">
        <span role="status">
          {count < choices ? count + " of " : ""}
          {choices.toLocaleString()} {choices === 1 ? "track" : "tracks"}
        </span>
        {saved ? (
          <Button onClick={toggleBasket}>Back to results</Button>
        ) : (
          <>
            {before && learned && <MatchRulesSwitch standard />}
            <SelectMenu
              aria-label="Sort tracks to add"
              value={sort}
              onValueChange={(sort) => visit({ sort })}
            >
              <option value="auto">
                {terms.length ? "Relevance" : hasFit ? "Best fit" : "Title A–Z"} (auto)
              </option>
              {hasFit && <option value="match">Best fit</option>}
              <option value="title">Title A–Z</option>
              <option value="artist">Artist A–Z</option>
              <option value="recent">Recently added</option>
              <option value="bpm">BPM</option>
              <option value="key">Key</option>
            </SelectMenu>
          </>
        )}
      </div>
    </div>
  );
}
