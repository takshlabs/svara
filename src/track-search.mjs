import { note } from "./music.mjs";

export function searchText(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}#]+/gu, " ")
    .trim();
}

export function searchTerms(value) {
  return searchText(value).split(" ").filter(Boolean);
}

export function matchesText(value, terms) {
  return terms.every((term) => value.includes(term));
}

export function indexTrack(track) {
  const title = searchText(track.title);
  const artist = searchText(track.artist);
  const file = searchText(track.path?.split(/[\\/]/).at(-1));
  const text = [
    title,
    artist,
    file,
    searchText(
      [
        track.genre,
        track.mood,
        track.key,
        note(track.key),
        track.album,
        track.notes,
        ...(track.tags || []),
        ...(track.ml?.tags || []),
        track.folder,
        track.bpm > 0 ? `${track.bpm} BPM` : "",
      ].join(" "),
    ),
  ].join(" ");
  return { title, artist, file, text };
}

export function relevance({ title, artist, file }, terms) {
  if (!terms.length) return 0;
  const phrase = terms.join(" ");
  return (
    (title === phrase
      ? 100
      : title.startsWith(phrase)
        ? 25
        : title.includes(phrase)
          ? 15
          : 0) +
    (artist === phrase ? 12 : file.includes(phrase) ? 8 : 0) +
    terms.reduce(
      (score, term) =>
        score +
        (title === term
          ? 20
          : title.startsWith(term)
            ? 7
            : title.includes(term)
              ? 5
              : artist.includes(term)
                ? 4
                : file.includes(term)
                  ? 2
                  : 0),
      0,
    )
  );
}
