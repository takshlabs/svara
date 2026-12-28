// A small D1 look-alike over node:sqlite, for driving the Worker in tests.

const ROWS = /^\s*select\b|\breturning\b/i;

function all(db, sql, args) {
  const rows = db.prepare(sql).all(...args);
  return { results: rows.map((row) => ({ ...row })), success: true };
}

function run(db, sql, args) {
  const info = db.prepare(sql).run(...args);
  return {
    success: true,
    meta: {
      changes: Number(info.changes),
      last_row_id: Number(info.lastInsertRowid),
    },
  };
}

function execute(db, sql, args) {
  return ROWS.test(sql) ? all(db, sql, args) : run(db, sql, args);
}

export function d1(db) {
  function statement(sql, args) {
    return {
      sql,
      args,
      bind: (...next) => statement(sql, next),
      async first(column) {
        const row = all(db, sql, args).results[0];
        if (!row) return null;
        return column === undefined ? row : row[column];
      },
      async all() {
        return all(db, sql, args);
      },
      async run() {
        return run(db, sql, args);
      },
    };
  }

  return {
    prepare: (sql) => statement(sql, []),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = statements.map((s) => execute(db, s.sql, s.args));
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    exec: (sql) => db.exec(sql),
  };
}
