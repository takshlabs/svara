// A flow is a set that can branch: { nodes: [{ key, id, x, y }], links: [[from, to]] }.
// `key` names a place in the flow and `id` the track there, so one track can appear in
// several places. Links never form a loop. Order carries meaning: a track's first link
// is its main next track, and the first linked start begins the main path. Functions
// return a new flow and leave the one they were given alone.
export const cardWidth = 232;
export const cardHeight = 68;
export const stepX = 360; // leaves room for the label on a link
export const stepY = 96;
const maxNodes = 2000;
const maxLinks = 4 * maxNodes;

const newKey = () => crypto.randomUUID().slice(0, 13);
export const nextOf = (flow, key) =>
  flow.links.filter((l) => l[0] === key).map((l) => l[1]);
export const linkKey = ([a, b]) => a + ">" + b;

// Every place that can be reached from key, including key itself.
export function downstream(flow, key) {
  const seen = new Set([key]);
  for (const k of seen) for (const next of nextOf(flow, k)) seen.add(next);
  return seen;
}

// Track ids along the main path. This is what plays and exports as a plain list.
export function mainPath(flow) {
  return mainKeys(flow).map((k) => flow.nodes.find((n) => n.key === k).id);
}
export function mainKeys(flow) {
  const entered = new Set(flow.links.map((l) => l[1]));
  const first = new Map();
  for (const [a, b] of flow.links) if (!first.has(a)) first.set(a, b);
  const starts = flow.nodes.filter((n) => !entered.has(n.key));
  const path = [];
  let key = (starts.find((n) => first.has(n.key)) ?? starts[0])?.key;
  for (; key; key = first.get(key)) path.push(key);
  return path;
}

// Make the main path run through a place, or through both ends of a link. It gets
// there by the main path where it can, and carries on by main links afterwards.
export function through(flow, stops) {
  const main = new Set(mainKeys(flow));
  const route = [...stops];
  for (;;) {
    const into = flow.links.filter((l) => l[1] === route[0]).map((l) => l[0]);
    if (!into.length) break;
    route.unshift(into.find((k) => main.has(k)) ?? into[0]);
  }
  const first = new Set(route.slice(1).map((k, i) => linkKey([route[i], k])));
  const front = (items, test) => [
    ...items.filter(test),
    ...items.filter((x) => !test(x)),
  ];
  return {
    nodes: front(flow.nodes, (n) => n.key === route[0]),
    links: front(flow.links, (l) => first.has(linkKey(l))),
  };
}

// The nearest free place at or around y in a column.
function free(nodes, x, y) {
  const taken = (at) =>
    nodes.some(
      (n) =>
        Math.abs(n.x - x) < cardWidth + 20 && Math.abs(n.y - at) < stepY - 8,
    );
  for (let i = 0; ; i++)
    for (const at of i ? [y + i * stepY, y - i * stepY] : [y])
      if (!taken(at)) return { x, y: at };
}

// Tracks in a row, each leading to the next.
export function chain(ids) {
  const nodes = ids.map((id, i) => ({ key: newKey(), id, x: i * stepX, y: 0 }));
  return {
    nodes,
    links: nodes.slice(1).map((n, i) => [nodes[i].key, n.key]),
  };
}

// Place tracks on their own, stacked down from a point.
export function place(flow, ids, x, y) {
  const nodes = [...flow.nodes];
  for (const id of ids) {
    const spot = free(nodes, x, y);
    nodes.push({ key: newKey(), id, ...spot });
    y = spot.y + stepY;
  }
  return { ...flow, nodes };
}

// Make each track a next option after `from`.
export function branch(flow, from, ids) {
  const parent = flow.nodes.find((n) => n.key === from);
  const nodes = [...flow.nodes],
    links = [...flow.links];
  for (const id of ids) {
    const node = {
      key: newKey(),
      id,
      ...free(nodes, parent.x + stepX, parent.y),
    };
    nodes.push(node);
    links.push([from, node.key]);
  }
  return { nodes, links };
}

// Why two places can't be linked, or null when they can.
export function linkProblem(flow, from, to) {
  if (from === to) return "A track can't lead to itself.";
  if (flow.links.some(([a, b]) => a === from && b === to))
    return "Those tracks are already linked.";
  if (downstream(flow, to).has(from))
    return "That link would make a loop. Add the track again to play it twice.";
  return null;
}
export const link = (flow, from, to) => ({
  ...flow,
  links: [...flow.links, [from, to]],
});
export const unlink = (flow, from, to) => ({
  ...flow,
  links: flow.links.filter(([a, b]) => a !== from || b !== to),
});

// Put places between the two ends of a link, keeping the link's rank as an option.
function splice(flow, [from, to], keys) {
  const chain = [from, ...keys, to];
  const pairs = chain.slice(1).map((k, i) => [chain[i], k]);
  return {
    ...flow,
    links: flow.links.flatMap((l) =>
      l[0] === from && l[1] === to ? pairs : [l],
    ),
  };
}

// Insert tracks into a link, moving what follows along when there isn't room.
export function insert(flow, [from, to], ids) {
  const a = flow.nodes.find((n) => n.key === from),
    b = flow.nodes.find((n) => n.key === to);
  const short = a.x + stepX * (ids.length + 1) - b.x;
  const after = short > 0 ? downstream(flow, to) : new Set();
  const moved = flow.nodes.map((n) =>
    after.has(n.key) ? { ...n, x: n.x + short } : n,
  );
  const added = [];
  ids.forEach((id, i) => {
    const y = a.y + ((b.y - a.y) * (i + 1)) / (ids.length + 1);
    const spot = free([...moved, ...added], a.x + stepX * (i + 1), y);
    added.push({ key: newKey(), id, ...spot });
  });
  return splice(
    { ...flow, nodes: [...moved, ...added] },
    [from, to],
    added.map((n) => n.key),
  );
}

// Unhook a place, joining the tracks before it to the tracks after it.
export function detach(flow, key) {
  const after = nextOf(flow, key);
  const seen = new Set();
  const links = flow.links
    .flatMap(([a, b]) =>
      b === key ? after.map((next) => [a, next]) : a === key ? [] : [[a, b]],
    )
    .filter((l) => !seen.has(linkKey(l)) && seen.add(linkKey(l)));
  return { ...flow, links };
}
export function remove(flow, keys) {
  for (const key of keys) flow = detach(flow, key);
  const gone = new Set(keys);
  return { ...flow, nodes: flow.nodes.filter((n) => !gone.has(n.key)) };
}

// Move a place that is already in the flow into a link.
export function moveInto(flow, key, on) {
  if (on.includes(key)) return flow;
  return splice(detach(flow, key), on, [key]);
}

// Line the flow up in columns, main path along the top.
export function arrange(flow) {
  const depth = new Map(flow.nodes.map((n) => [n.key, 0]));
  // Without loops, the longest route settles within one pass per place.
  for (let changed = true; changed;) {
    changed = false;
    for (const [a, b] of flow.links)
      if (depth.get(b) <= depth.get(a)) {
        depth.set(b, depth.get(a) + 1);
        changed = true;
      }
  }
  const order = [];
  const visit = (key) => {
    if (order.includes(key)) return;
    order.push(key);
    nextOf(flow, key).forEach(visit);
  };
  mainKeys(flow).slice(0, 1).forEach(visit);
  const entered = new Set(flow.links.map((l) => l[1]));
  flow.nodes.filter((n) => !entered.has(n.key)).forEach((n) => visit(n.key));
  const rows = new Map(),
    spots = new Map();
  for (const key of order) {
    const column = depth.get(key);
    const parents = flow.links
      .filter((l) => l[1] === key && spots.has(l[0]))
      .map((l) => spots.get(l[0]).y / stepY);
    // Loose tracks go below everything placed so far.
    const wanted = parents.length
      ? Math.min(...parents)
      : Math.max(0, ...rows.values());
    const row = Math.max(rows.get(column) ?? 0, wanted);
    rows.set(column, row + 1);
    spots.set(key, { x: column * stepX, y: row * stepY });
  }
  return {
    ...flow,
    nodes: flow.nodes.map((n) => ({ ...n, ...spots.get(n.key) })),
  };
}

// Add tracks from outside the Flow view, below what's there. Tracks already placed
// are skipped, as they are when adding to other sets.
export function addToFlow(flow, ids) {
  const placed = new Set(flow.nodes.map((n) => n.id));
  const fresh = [...new Set(ids)].filter((id) => !placed.has(id));
  if (!flow.nodes.length) return chain(fresh);
  const x = Math.min(...flow.nodes.map((n) => n.x)),
    y = Math.max(...flow.nodes.map((n) => n.y)) + stepY;
  return place(flow, fresh, x, y);
}

// A list with its flow replaced, and its track list following the main path.
export const withFlow = (list, flow) => ({
  ...list,
  flow,
  chapters: [{ ...list.chapters[0], ids: mainPath(flow) }],
});

// Check a flow before saving it. Places whose track is gone are taken out and the
// tracks around them joined up.
export function cleanFlow(flow, valid) {
  if (!Array.isArray(flow?.nodes) || !Array.isArray(flow.links))
    throw Error("Invalid flow");
  if (flow.nodes.length > maxNodes)
    throw Error(`A flow can have up to ${maxNodes} tracks`);
  // Removal and routing walk the links for each place, so bound them like the places.
  if (flow.links.length > maxLinks) throw Error("Invalid flow");
  const keys = new Set();
  const nodes = flow.nodes.map((n) => {
    if (
      typeof n?.key !== "string" ||
      !n.key ||
      n.key.length > 40 ||
      keys.has(n.key) ||
      typeof n.id !== "string" ||
      !Number.isFinite(n.x) ||
      !Number.isFinite(n.y)
    )
      throw Error("Invalid flow");
    keys.add(n.key);
    return { key: n.key, id: n.id, x: n.x, y: n.y };
  });
  const seen = new Set();
  for (const l of flow.links) {
    if (!Array.isArray(l) || l.length !== 2 || !l.every((k) => keys.has(k)))
      throw Error("Invalid flow");
    if (seen.has(linkKey(l))) throw Error("Invalid flow");
    seen.add(linkKey(l));
  }
  // Take away places nothing leads to until none are left; a loop never empties.
  const waiting = new Map(nodes.map((n) => [n.key, 0])),
    next = new Map(nodes.map((n) => [n.key, []]));
  for (const [a, b] of flow.links) {
    waiting.set(b, waiting.get(b) + 1);
    next.get(a).push(b);
  }
  const ready = nodes.map((n) => n.key).filter((k) => !waiting.get(k));
  for (const k of ready)
    for (const b of next.get(k)) {
      waiting.set(b, waiting.get(b) - 1);
      if (!waiting.get(b)) ready.push(b);
    }
  if (ready.length < nodes.length) throw Error("A flow can't loop");
  const clean = { nodes, links: flow.links.map(([a, b]) => [a, b]) };
  return remove(
    clean,
    nodes.filter((n) => !valid.has(n.id)).map((n) => n.key),
  );
}
