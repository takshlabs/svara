// Choose between the two forks of next-track rules: Classic (Svara's own match
// score) and Learned (weights learned from the DJ's ordered playlists).
import { useEffect, useMemo, useState } from "react";
import { api, useApp } from "./common";
import { rank } from "./music.mjs";
import { prepare, suggest } from "./rules.mjs";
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

// Tracks to mix after t, best first, by the chosen rules. Classic keeps Svara's
// order unchanged. Learned lists one copy per song.
export function useRankedMatches(t, tracks, active) {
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
          )
        : null,
    [fork, active, tracks, vectors],
  );
  return useMemo(() => {
    if (!t || !active) return [];
    if (!fork || !ctx)
      return rank(
        tracks.filter((x) => x.id !== t.id),
        t,
      );
    return suggest(ctx, t.id, fork, Infinity).map((s) => s.track);
  }, [t, tracks, active, fork, ctx]);
}

// The Learned fork when it is chosen and has been learned, else null (Classic).
function useActiveFork(library) {
  const rules = library.matchRules;
  return useMemo(
    () => (rules?.fork === "learned" ? learnedFork(rules.learned) : null),
    [rules?.fork, rules?.learned],
  );
}

export function MatchRulesSwitch() {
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
        ["classic", "Classic", "Svara's rules"],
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
