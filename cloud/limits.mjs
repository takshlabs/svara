// Fixed-window counters in D1. One row per key; the window restarts on the
// first hit after it has passed.

export async function hit(DB, key, max, windowMs, now) {
  const count = await DB.prepare(
    `INSERT INTO limits (k, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(k) DO UPDATE SET
       window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END,
       count = CASE WHEN ? - window_start >= ? THEN 1 ELSE count + 1 END
     RETURNING count`,
  )
    .bind(key, now, now, windowMs, now, now, windowMs)
    .first("count");
  return count <= max;
}

export async function used(DB, key, windowMs, now) {
  const row = await DB.prepare(
    "SELECT window_start, count FROM limits WHERE k = ?",
  )
    .bind(key)
    .first();
  return row && now - row.window_start < windowMs ? row.count : 0;
}
