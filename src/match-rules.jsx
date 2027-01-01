// Choose between the two forks of next-track rules: Classic (Srāva's own match
// score) and Learned (weights learned from the DJ's ordered playlists).
import { useEffect, useMemo, useState } from "react";
import { api, useApp } from "./common";
import { onePerSong } from "./copies.mjs";
import { match, rank } from "./music.mjs";
import { prepare, scoreAll, suggest } from "./rules.mjs";
import { learnedFork } from "./learn.mjs";
import { decodeVector } from "./sound.mjs";

// Sound vectors by track id, fetched once Learned needs them and again when the
// number of stored vectors changes.
let loaded = { count: -1, vectors: new Map() };
function useSoundVectors(wanted, count) {
  const [vectors, setVectors] = useState(loaded.vectors);
  useEffect(() => {
    if (!wanted || !count || loaded.count === count) return;
    let live = true;
    api("sound-vectors").then(
      ({ ids, vectors: v }) => {
        loaded = {
          count,
          vectors: new Map(ids.map((id, i) => [id, decodeVector(v[i])])),
        };
        if (live) setVectors(loaded.vectors);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [wanted, count]);
  return wanted ? vectors : null;
}

// The chosen fork (null for Classic) and the library prepared for it.
function useRules(tracks, active) {
  const { library } = useApp();
  const fork = useActiveFork(library);
  const vectors = useSoundVectors(
    !!(fork?.weights.sound && active),
    library.sound?.count,
  );
  const ctx = useMemo(
    () =>
      fork && active
        ? prepare(
            vectors?.size
              ? tracks.map((t) =>
                  vectors.has(t.id) ? { ...t, vector: vectors.get(t.id) } : t,
                )
              : tracks,
            library.alike,
          )
        : null,
    [fork, active, tracks, vectors, library.alike],
  );
  return { fork, ctx };
}

// Tracks to mix after t, best first, by the chosen rules, one copy per song. Classic
// keeps Srāva's own order.
export function useRankedMatches(t, tracks, active) {
  const { songOf } = useApp();
  const { fork, ctx } = useRules(tracks, active);
  return useMemo(() => {
    if (!t || !active) return [];
    if (!fork || !ctx) return onePerSong(rank(tracks, t), songOf, [t.id]);
    return suggest(ctx, t.id, fork, Infinity).map((s) => s.track);
  }, [t, tracks, active, fork, ctx, songOf]);
}

// A few tracks put in order as the next one after t, by the chosen rules. They are
// scored against the whole library. Copies of t itself go last.
export function useNextOrder(t, some, active) {
  const { tracks, songOf } = useApp();
  const { fork, ctx } = useRules(tracks, active);
  return useMemo(() => {
    if (!t || !active) return some;
    const from = ctx?.index.get(t.id);
    const scores = from === undefined ? null : scoreAll(ctx, from, fork);
    const score = new Map(
      some.map((x) => {
        if (songOf.get(x.id) === songOf.get(t.id)) return [x.id, -Infinity];
        if (!scores) return [x.id, match(t, x).score];
        return [x.id, scores[ctx.index.get(x.id)]];
      }),
    );
    // Equal scores keep the order they came in; -Infinity can't be subtracted.
    return [...some].sort((a, b) => {
      const [x, y] = [score.get(a.id), score.get(b.id)];
      return x === y ? 0 : y > x ? 1 : -1;
    });
  }, [t, some, active, fork, ctx, songOf]);
}

// The Learned fork when it is chosen and has been learned, else null (Classic).
function useActiveFork(library) {
  const rules = library.matchRules;
  return useMemo(
    () => (rules?.fork === "learned" ? learnedFork(rules.learned) : null),
    [rules?.fork, rules?.learned],
  );
}

export function MatchRulesSwitch({ standard = false } = {}) {
  const { library, setMatchFork } = useApp();
  const rules = library.matchRules;
  const learned = learnedFork(rules?.learned);
  const current = rules?.fork === "learned" && learned ? "learned" : "classic";
  return (
    <div
      className="explore-segmented match-rules"
      role="group"
      aria-label="Next-track rules"
    >
      {[
        ["classic", standard ? "Standard" : "Classic", "Srāva's rules"],
        [
          "learned",
          "Learned",
          learned
            ? "Rules " + learned.source
            : "Learn from your playlists in Settings → Library first",
        ],
      ].map(([id, label, title]) => (
        <button
          key={id}
          className="btn"
          aria-pressed={current === id}
          disabled={id === "learned" && !learned}
          title={title}
          onClick={() => setMatchFork(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
