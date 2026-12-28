import { HttpError, json } from "./http.mjs";

const kinds = new Set(["track", "list", "mix", "pref"]);
const idPattern = /^[A-Za-z0-9._:|-]{1,200}$/;
const limit = 250000;

function valid(row) {
  return (
    kinds.has(row?.kind) &&
    typeof row.id === "string" &&
    idPattern.test(row.id) &&
    Number.isSafeInteger(row.base) &&
    row.base >= 0 &&
    (row.deleted === true
      ? row.data === null
      : row.deleted === false &&
        row.data !== null &&
        typeof row.data === "object" &&
        !Array.isArray(row.data) &&
        JSON.stringify(row.data).length <= 262144)
  );
}

function record(row) {
  return { ...row, data: JSON.parse(row.data), deleted: Boolean(row.deleted) };
}

export class SyncVault {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.init();
  }

  init() {
    this.sql
      .exec(`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v INTEGER);
 CREATE TABLE IF NOT EXISTS records(kind TEXT,id TEXT,seq INTEGER NOT NULL,data TEXT,deleted INTEGER NOT NULL DEFAULT 0,device TEXT,updated INTEGER NOT NULL,PRIMARY KEY(kind,id));
 CREATE INDEX IF NOT EXISTS records_seq ON records(seq);
 INSERT OR IGNORE INTO meta VALUES ('seq',0),('live',0);`);
  }

  pull(url) {
    const since = Math.max(
      0,
      Number.parseInt(url.searchParams.get("since"), 10) || 0,
    );
    const count = Math.max(
      1,
      Math.min(500, Number(url.searchParams.get("limit") ?? 500) || 1),
    );
    const records = [];
    let more = false;
    let size = 0;
    for (const row of this.sql.exec(
      "SELECT * FROM records WHERE seq>? ORDER BY seq LIMIT ?",
      since,
      Math.floor(count) + 1,
    )) {
      // A page of 500 large changes can exceed the memory of the Worker.
      if (records.length >= Math.floor(count) || size >= 4 * 1024 * 1024) {
        more = true;
        break;
      }
      size += row.data?.length ?? 0;
      records.push(record(row));
    }
    return json({ records, next: records.at(-1)?.seq ?? since, more });
  }

  push({ records, device, now }) {
    if (!Array.isArray(records) || !records.every(valid))
      throw new HttpError(
        400,
        "Svara sent a sync change it cannot store.",
        "record",
      );
    if (records.length > 200)
      throw new HttpError(413, "This request is too large.", "size");
    return this.storage.transactionSync(() => {
      const applied = [],
        conflicts = [];
      let { seq, live } = Object.fromEntries(
        this.sql
          .exec("SELECT k,v FROM meta")
          .toArray()
          .map(({ k, v }) => [k, v]),
      );
      for (const { kind, id, base, data, deleted } of records) {
        const [current] = this.sql
          .exec("SELECT * FROM records WHERE kind=? AND id=?", kind, id)
          .toArray();
        const matches = current
          ? current.seq === base || (current.deleted && base === 0)
          : base === 0;
        if (!matches) {
          // A stale client may refer to an id the vault has never seen.
          conflicts.push(
            current
              ? record(current)
              : {
                  kind,
                  id,
                  seq: 0,
                  data: null,
                  deleted: true,
                  device: null,
                  updated: now,
                },
          );
          continue;
        }
        live += Number(!deleted) - Number(Boolean(current && !current.deleted));
        if (live > limit)
          throw new HttpError(
            413,
            "Your library is larger than sync supports.",
            "quota",
          );
        this.sql.exec(
          "INSERT OR REPLACE INTO records(kind,id,seq,data,deleted,device,updated) VALUES (?,?,?,?,?,?,?)",
          kind,
          id,
          ++seq,
          deleted ? null : JSON.stringify(data),
          Number(deleted),
          device,
          now,
        );
        applied.push({ kind, id, seq });
      }
      this.sql.exec(
        "INSERT OR REPLACE INTO meta VALUES ('seq',?),('live',?)",
        seq,
        live,
      );
      return { applied, conflicts };
    });
  }

  export() {
    // Stream one record at a time so large libraries fit in memory.
    const rows = this.sql
      .exec("SELECT * FROM records WHERE deleted=0 ORDER BY kind,id")
      [Symbol.iterator]();
    const encoder = new TextEncoder();
    let first = true;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('{"records":['));
        },
        pull(controller) {
          const row = rows.next();
          if (row.done) {
            controller.enqueue(encoder.encode("]}"));
            controller.close();
            return;
          }
          controller.enqueue(
            encoder.encode(
              (first ? "" : ",") + JSON.stringify(record(row.value)),
            ),
          );
          first = false;
        },
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Content-Disposition": 'attachment; filename="svara-library.json"',
        },
      },
    );
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      switch (request.method + " " + url.pathname) {
        case "GET /pull":
          return this.pull(url);
        case "POST /push":
          return json(this.push(await request.json()));
        case "POST /export":
          return this.export();
        case "POST /destroy":
          await this.storage.deleteAll();
          return json({ ok: true });
        default:
          return json({ error: "Not found.", code: "not_found" }, 404);
      }
    } catch (error) {
      if (error instanceof HttpError)
        return json({ error: error.message, code: error.code }, error.status);
      throw error;
    }
  }
}

export function vaultRequest(env, userId, path, method = "POST", body) {
  const vault = env.VAULT.get(env.VAULT.idFromName(userId));
  return vault.fetch(
    new Request("https://vault" + path, { method, body: JSON.stringify(body) }),
  );
}
