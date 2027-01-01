import { createHash, randomUUID } from "node:crypto";
import {
  trackRecord,
  listRecord,
  mixRecords,
  prefRecords,
  merge3,
  stable,
  PREF_KEYS,
} from "../src/portable.mjs";
const hash = (data) => createHash("sha256").update(stable(data)).digest("hex");
const key = (kind, id) => kind + "\0" + id;
// A local analysis can differ from the analysis on the first computer.
// Compare against the shared grid until the user edits it.
function sharedTrack(data, base) {
  if (!data || !base) return data;
  const shared = { ...data };
  for (const field of ["bpm", "key", "energy"]) {
    const source = field + "Source";
    if (data[source] === "Manual") continue;
    for (const k of [field, source, ...(field === "energy" ? ["dance"] : [])]) {
      if (k in base) shared[k] = base[k];
      else delete shared[k];
    }
  }
  if (base.hints) shared.hints = { ...base.hints, song: data.hints.song };
  return shared;
}

function snapshot(l) {
  const tracks = l.trackBySid(),
    ids = new Map(),
    records = new Map();
  const add = (kind, id, data) =>
    records.set(key(kind, id), { kind, id, data });
  for (const [sid, t] of tracks) {
    ids.set(t.id, sid);
    if (!t.unresolved) add("track", sid, trackRecord(t));
  }
  for (const list of l.lists()) {
    const data = listRecord(list, (id) => ids.get(id));
    if (data) add("list", list.id, data);
  }
  for (const { id, data } of mixRecords(l.setting("mixes") || {}, (id) =>
    ids.get(id),
  ))
    add("mix", id, data);
  for (const { id, data } of prefRecords(
    Object.fromEntries(PREF_KEYS.map((k) => [k, l.setting(k)])),
    (id) => ids.get(id),
  ))
    add("pref", id, data);
  return { tracks, records };
}
function apply(l, rows) {
  let { tracks, records } = snapshot(l);
  const hidden = new Set(l.setting("syncHidden") || []);
  const valid = new Set([...tracks.values()].map((t) => t.id));
  const candidates = new Map();
  const reserved = new Set(
    rows.filter((r) => r.kind === "track").map((r) => r.id),
  );
  for (const t of tracks.values()) {
    if (!t.path || reserved.has(t.sid)) continue;
    const song = records.get(key("track", t.sid))?.data.hints.song;
    if (!song) continue;
    if (!candidates.has(song)) candidates.set(song, []);
    candidates.get(song).push(t);
  }
  let adopted = false;
  const localId = (sid) => {
    if (!tracks.has(sid)) {
      const id = l.createPlaceholder(sid, { title: "Unknown track" }, true);
      valid.add(id);
      tracks.set(sid, l.get(id));
    }
    return tracks.get(sid).id;
  };
  // Resolve tracks before any references on this page.
  for (const r of [...rows].sort(
    (a, b) => Number(b.kind === "track") - Number(a.kind === "track"),
  )) {
    const { kind, id, seq } = r;
    if (kind === "pref" && !PREF_KEYS.includes(id)) continue;
    const state = l.syncState(kind, id);
    if (state && seq <= state.seq) continue;
    if (adopted && kind !== "track") {
      records = snapshot(l).records;
      adopted = false;
    }
    let local = records.get(key(kind, id))?.data;
    const save = () =>
      l.setSyncState(kind, id, { seq, base: r.data, hash: hash(r.data) });
    let t = tracks.get(id);
    if (kind === "track" && !t && hidden.has(id)) {
      save();
      continue;
    }
    if (kind === "track" && !t && !r.deleted && r.data.hints?.song) {
      const matches = (candidates.get(r.data.hints.song) || []).filter(
        (x) =>
          x.path &&
          !l.syncState("track", x.sid) &&
          Number.isFinite(x.duration) &&
          Number.isFinite(r.data.duration) &&
          Math.abs(x.duration - r.data.duration) <= 1.5,
      );
      if (matches.length === 1) {
        t = matches[0];
        adopted = true;
        tracks.delete(t.sid);
        t.sid = id;
        l.save(t);
        tracks.set(id, t);
        local = trackRecord(t);
      }
    }
    if (kind === "track" && t?.path) local = sharedTrack(local, state?.base);
    if (
      r.deleted &&
      local &&
      !t?.hidden &&
      (!state || hash(local) !== state.hash)
    ) {
      save();
      continue;
    }
    const { data, conflict } = r.deleted
      ? { data: null }
      : merge3(kind, state?.base, local, r.data);
    if (kind === "track") {
      if (!data) {
        if (t) {
          l.mutate({ action: "remove", ids: [t.id] }, true);
          valid.delete(t.id);
        }
        tracks.delete(id);
      } else {
        const updated = l.applyRemoteTrack(
          localId(id),
          data,
          state?.base || {},
        );
        tracks.set(id, updated);
      }
    } else if (kind === "list") {
      if (!data) l.mutate({ action: "delete", id });
      else {
        const old = l.lists().find((v) => v.id === id);
        if (conflict) {
          const {
            origin,
            snapshot,
            occurrence,
            omitted,
            demo,
            localEdits,
            ...copy
          } = old;
          l.saveList({
            ...copy,
            id: randomUUID(),
            name: old.name + " (this computer)",
          });
        }
        const { name, kind: category, folders, canvas, chapters, flow } = data;
        l.saveRemoteList(
          {
            id,
            name,
            kind: category,
            folders,
            canvas,
            chapters: chapters.map((ch) => ({
              ...ch,
              ids: ch.ids.map(localId),
            })),
            flow: flow && {
              nodes: flow.nodes.map((n) => ({ ...n, id: localId(n.id) })),
              links: flow.links,
            },
          },
          old,
          valid,
        );
      }
    } else if (kind === "mix") {
      const mixes = l.setting("mixes") || {},
        pair = id.split("|");
      if (data) mixes[JSON.stringify(pair.map(localId))] = data;
      else if (pair.every((s) => tracks.has(s)))
        delete mixes[JSON.stringify(pair.map(localId))];
      l.setting("mixes", mixes);
    } else if (kind === "pref") {
      if (!data) l.db.prepare("DELETE FROM settings WHERE k=?").run(id);
      else
        l.setting(id, id === "basket" ? data.value.map(localId) : data.value);
    }
    save();
  }
}
function changes(l) {
  const { records, tracks } = snapshot(l),
    hidden = new Set(l.setting("syncHidden") || []),
    states = l.allSyncState(),
    result = [];
  for (const [k, row] of records) {
    const old = states.get(k);
    states.delete(k);
    if (old?.hash === hash(row.data)) continue;
    if (row.kind === "track") {
      const track = tracks.get(row.id);
      if (track.hidden || hidden.has(row.id)) continue;
      if (old && track.path) {
        row.data = sharedTrack(row.data, l.syncState("track", row.id).base);
        if (old.hash === hash(row.data)) continue;
      }
    }
    if (row.kind === "mix" && row.id.includes("?")) continue;
    const missing = (sid) => sid.startsWith("?");
    if (
      row.kind === "list" &&
      (row.data.chapters.some((c) => c.ids.some(missing)) ||
        row.data.flow?.nodes.some((n) => missing(n.id)))
    )
      continue;
    if (
      row.kind === "pref" &&
      row.id === "basket" &&
      row.data.value.some(missing)
    )
      continue;
    result.push({ ...row, base: old?.seq || 0, deleted: false });
  }
  for (const [k, s] of states)
    if (s.hash !== hash(null)) {
      const [kind, id] = k.split("\0");
      if (kind === "track" && (hidden.has(id) || tracks.has(id))) continue;
      result.push({ kind, id, base: s.seq, data: null, deleted: true });
    }
  return result;
}
const messages = {
  off: "Sign in to sync this library.",
  paused: "Sync is paused while Svara is read-only.",
  syncing: "Syncing…",
};
function relativeTime(last, now) {
  const minutes = Math.floor((now - last) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  return "at " + new Date(last).toTimeString().slice(0, 5);
}
export class Sync {
  constructor({
    library,
    account,
    now = Date.now,
    interval = 120e3,
    debounce = 15e3,
    poll = 5e3,
  }) {
    Object.assign(this, {
      l: library,
      a: account,
      now,
      interval,
      debounce,
      poll,
      generation: 0,
      last: null,
      pending: 0,
      state: "off",
    });
  }
  status() {
    const state = this.a.token ? this.state : "off";
    const text =
      state === "idle"
        ? this.last == null
          ? "Not synced yet"
          : "Synced " + relativeTime(this.last, this.now())
        : (messages[state] ?? this.message);
    return {
      state,
      last: this.last,
      pending: this.pending,
      error: state === "error" ? text : null,
      text,
    };
  }
  stop() {
    this.generation++;
    clearInterval(this.timer);
    clearTimeout(this.changed);
    this.running = null;
    this.pending = 0;
    this.state = "off";
  }
  start() {
    this.stop();
    this.revision = this.l.revision();
    this.next = this.now() + this.interval;
    this.timer = setInterval(() => {
      if (!this.a.token || this.running) return;
      const revision = this.l.revision();
      if (this.revision !== revision) {
        this.revision = revision;
        clearTimeout(this.changed);
        this.changed = setTimeout(() => void this.run(), this.debounce).unref();
      }
      if (this.now() >= this.next) void this.run();
    }, this.poll).unref();
    if (this.a.token) void this.run();
  }
  run() {
    if (this.running) return this.running;
    const generation = this.generation;
    clearTimeout(this.changed);
    this.running = this.cycle(generation)
      .catch((error) => {
        if (generation !== this.generation) return;
        this.state =
          !this.a.token || error.status === 401
            ? "off"
            : error.status === 402
              ? "paused"
              : "error";
        this.message = /could not reach|fetch failed|network/i.test(
          error.message,
        )
          ? "Could not reach Svara Cloud. Sync will try again."
          : error.message;
      })
      .then(() => {
        if (generation === this.generation) {
          this.running = null;
          this.next = this.now() + this.interval;
        }
        return this.status();
      });
    return this.running;
  }
  async cycle(generation) {
    const { l, a } = this,
      { user } = a;
    if ((!a.signedIn && !a.token) || !user) return (this.state = "off");
    if (a.releaseSessions && !a.status().features?.includes("cloudSync")) {
      this.message = "Cloud sync requires Pro.";
      return (this.state = "paused");
    }
    const owner = l.setting("syncAccount");
    if (owner && owner.id !== user.id) {
      this.message =
        "This library syncs with " +
        owner.email +
        ". Sign in with that account, or start a new library to sync with this one.";
      return (this.state = "linked");
    }
    const check = () => {
      if (
        this.generation !== generation ||
        user.id !== a.user?.id
      )
        throw Error("Sync stopped.");
    };
    const request = async (method, path, body) => {
      check();
      const { status, json } = await a.request(method, path, body);
      check();
      if (status === 402) {
        await a.refresh();
        check();
      }
      if (status !== 200)
        throw Object.assign(
          Error(json?.error || "Could not sync this library."),
          { status },
        );
      return json;
    };
    this.state = "syncing";
    await l.ensureSids(check);
    check();
    let more = true;
    while (more) {
      const cursor = l.setting("syncCursor") ?? 0;
      const json = await request(
        "GET",
        "/api/sync?since=" + cursor + "&limit=500",
      );
      check();
      if (!l.setting("syncAccount"))
        l.setting("syncAccount", { id: user.id, email: user.email });
      if (json.records.length) apply(l, json.records);
      if (cursor !== json.next) l.setting("syncCursor", json.next);
      more = json.more;
    }
    let edited = false;
    for (let round = 0; round < 2; round++) {
      const queue = changes(l);
      this.pending = queue.length;
      if (!a.entitled()) return (this.state = "paused");
      if (!queue.length) break;
      let retry = false;
      while (queue.length) {
        if (!a.entitled()) return (this.state = "paused");
        const records = queue.splice(0, 200);
        while (
          records.length > 1 &&
          Buffer.byteLength(JSON.stringify({ records })) > 1000000
        )
          queue.unshift(...records.splice(Math.ceil(records.length / 2)));
        const revision = l.revision();
        const json = await request("POST", "/api/sync", { records });
        check();
        edited ||= l.revision() !== revision;
        l.atomic(() => {
          for (const { kind, id, seq } of json.applied) {
            const { data } = records.find(
              (x) => x.kind === kind && x.id === id,
            );
            l.setSyncState(kind, id, { seq, hash: hash(data), base: data });
          }
        });
        this.pending -= json.applied.length;
        if (json.conflicts.length) {
          apply(l, json.conflicts);
          retry = true;
        }
      }
      if (!retry) break;
    }
    this.last = this.now();
    if (edited || this.pending) this.pending = changes(l).length;
    if (!this.pending) this.revision = l.revision();
    this.state = "idle";
  }
}
