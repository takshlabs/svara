export function parseQuery(value) {
  const query = {};
  query.text = value.replace(
    /(^|\s)(?:key:(1[0-2]|[1-9])([ab])|bpm:(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?)(?=\s|$)/gi,
    (_, space, key, mode, min, max) => {
      if (key) query.key = key + mode.toUpperCase();
      else {
        query.min = Number(min);
        query.max = Number(max ?? min);
      }
      return space;
    },
  );
  return query;
}

export function inRange(track, query) {
  return (
    (!query.key || query.key === track.key) &&
    (query.min == null ||
      (track.bpm > 0 && track.bpm >= query.min && track.bpm <= query.max))
  );
}

export function extendSelection(current, ids, anchor, id, event) {
  const start = ids.indexOf(anchor),
    end = ids.indexOf(id);
  if (event.shiftKey && start >= 0 && end >= 0)
    return [
      ...new Set([
        ...current,
        ...ids.slice(Math.min(start, end), Math.max(start, end) + 1),
      ]),
    ];
  return current.includes(id)
    ? current.filter((x) => x !== id)
    : [...current, id];
}
