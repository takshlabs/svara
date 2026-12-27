export function doStorage(db) {
  return {
    sql: {
      exec(query, ...params) {
        let rows = [];
        if (/^\s*(select|with)\b|\breturning\b/i.test(query))
          rows = db
            .prepare(query)
            .all(...params)
            .map((row) => ({ ...row }));
        else if (params.length) db.prepare(query).run(...params);
        else db.exec(query);
        return {
          toArray: () => rows,
          one() {
            if (rows.length !== 1) throw new Error("Expected one row.");
            return rows[0];
          },
          [Symbol.iterator]: () => rows[Symbol.iterator](),
        };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    async deleteAll() {
      for (const { name } of db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        )
        .all())
        db.exec('DROP TABLE "' + name.replaceAll('"', '""') + '"');
    },
  };
}
