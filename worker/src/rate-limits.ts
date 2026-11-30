// A window starts on its first recorded request. This statement can be batched
// with the write it protects. changes() is zero once the counter is full.
export function countRequest(db: D1Database, key: string, now: number, duration: number, limit: number) {
  return db.prepare(`
    INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END,
      count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END
    WHERE window_start <= ? OR count < ?
  `).bind(key, now, now - duration, now - duration, now - duration, limit);
}
