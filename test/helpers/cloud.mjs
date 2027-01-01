// An in-process Svara Cloud: the Worker over an in-memory D1, a memory mailbox and a movable clock.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { generatePassKeys } from "../../cloud/crypto.mjs";
import worker from "../../cloud/worker.mjs";
import { SyncVault } from "../../cloud/vault.mjs";
import { doStorage } from "./do-sql.mjs";
import { d1 } from "./d1.mjs";

const MIGRATIONS = new URL("../../cloud/migrations/", import.meta.url);
const ORIGIN = "https://svara.test";
const START = Date.UTC(2026, 11, 26, 12, 0, 0);

function vaultNamespace(dir) {
  const instances = new Map();
  return {
    idFromName: String,
    get(id) {
      return {
        fetch(request) {
          if (!instances.has(id))
            instances.set(
              id,
              new SyncVault({
                storage: doStorage(
                  new DatabaseSync(
                    dir
                      ? join(
                          dir,
                          createHash("sha256").update(id).digest("hex") +
                            ".sqlite",
                        )
                      : ":memory:",
                  ),
                ),
              }),
            );
          return instances.get(id).fetch(request);
        },
      };
    },
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function createCloud(overrides = {}, dir) {
  const db = new DatabaseSync(dir ? join(dir, "accounts.sqlite") : ":memory:");
  // Like `wrangler d1 migrations apply`: each file runs once, so a kept preview database survives ALTER TABLE.
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY)");
  const applied = new Set(db.prepare("SELECT name FROM _migrations").all().map((r) => r.name));
  for (const file of readdirSync(MIGRATIONS).sort()) {
    if (!file.endsWith(".sql") || applied.has(file)) continue;
    try {
      db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
    } catch (error) {
      // A preview database from before this table existed already has the column.
      if (!/duplicate column name/.test(error.message)) throw error;
    }
    db.prepare("INSERT INTO _migrations (name) VALUES (?)").run(file);
  }

  const keys = await generatePassKeys();
  let time = START;
  const mailbox = [];
  const env = {
    DB: d1(db),
    AUTH_SECRET: "test-secret",
    MAIL_PROVIDER: "memory",
    MAILBOX: mailbox,
    CLOCK: () => time,
    PASS_PRIVATE_KEY: keys.privateKey,
    VAULT: vaultNamespace(dir),
    ...overrides,
  };

  async function call(
    method,
    path,
    { body, token, cookie, headers = {} } = {},
  ) {
    const sent = new Headers();
    if (body !== undefined) sent.set("Content-Type", "application/json");
    if (token) sent.set("Authorization", `Bearer ${token}`);
    if (cookie !== undefined) sent.set("Cookie", `svara_session=${cookie}`);
    if (headers["X-Svara"] !== null) sent.set("X-Svara", "1");
    for (const [name, value] of Object.entries(headers))
      if (value === null) sent.delete(name);
      else sent.set(name, value);

    const deferred = [];
    const response = await worker.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: sent,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      { waitUntil: task => deferred.push(task) },
    );
    await Promise.allSettled(deferred);
    return {
      status: response.status,
      json: parseJson(await response.text()),
      headers: response.headers,
    };
  }

  function lastCode(email) {
    const to = email.trim().toLowerCase();
    const mail = mailbox.findLast((message) => message.to === to);
    if (!mail) throw new Error(`No sign-in email was sent to ${to}`);
    return mail.text.split("\n")[0];
  }

  // Asking for a code twice for one email needs advance(60_000) in between: the resend limit applies here too.
  async function signIn(email, options = {}) {
    const started = await call("POST", "/api/auth/start", { body: { email } });
    if (started.status !== 200)
      throw new Error(
        `Sign-in start failed: ${started.status} ${JSON.stringify(started.json)}`,
      );
    const verified = await call("POST", "/api/auth/verify", {
      body: { email, code: lastCode(email), ...options },
    });
    if (verified.status !== 200)
      throw new Error(
        `Sign-in verify failed: ${verified.status} ${JSON.stringify(verified.json)}`,
      );
    if (options.device) return { token: verified.json.token, user: verified.json.user, ...(verified.json.refreshToken ? {refreshToken: verified.json.refreshToken} : {}) };
    const cookie = /svara_session=([^;]+)/.exec(
      verified.headers.get("set-cookie") ?? "",
    )?.[1];
    return { cookie, user: verified.json.user };
  }

  // Puts the Worker behind a real HTTP port on 127.0.0.1, for clients that use fetch.
  async function serve({ port = 0 } = {}) {
    const server = createServer(async (incoming, outgoing) => {
      try {
        const host = "127.0.0.1:" + server.address().port;
        if (
          incoming.headers.host !== host ||
          (incoming.headers.origin &&
            incoming.headers.origin !== "http://" + host)
        ) {
          outgoing.writeHead(403);
          outgoing.end();
          return;
        }
        const chunks = [];
        for await (const chunk of incoming) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const deferred = [];
        const response = await worker.fetch(
          new Request(`http://${incoming.headers.host}${incoming.url}`, {
            method: incoming.method,
            headers: incoming.headers,
            body: body.length ? body : undefined,
          }),
          env,
          { waitUntil: task => deferred.push(task) },
        );
        await Promise.allSettled(deferred);
        outgoing.statusCode = response.status;
        for (const [name, value] of response.headers)
          if (name !== "set-cookie") outgoing.setHeader(name, value);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) outgoing.setHeader("set-cookie", cookies);
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        outgoing.statusCode = 500;
        outgoing.end(String(error));
      }
    });
    // Like a real edge: idle keep-alive sockets stay open, so a client never races a closing socket and resends a POST.
    server.keepAliveTimeout = 65_000;
    await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
    return {
      url: `http://127.0.0.1:${server.address().port}`,
      close: () =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        }),
    };
  }

  return {
    env,
    db,
    mailbox,
    publicKey: keys.publicKey,
    now: () => env.CLOCK(),
    setNow(ms) {
      time = ms;
    },
    advance(ms) {
      time += ms;
    },
    call,
    lastCode,
    signIn,
    serve,
  };
}
