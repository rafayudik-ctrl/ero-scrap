-- Keeps D1 "rows read" low (free plan: 5,000,000 per day).
--
-- 1) Catalog sorted by duration. The date-ordered partial index cannot serve ORDER BY
--    duration_ms, so every page of "Mais longos"/"Mais curtos" read the whole catalog and
--    sorted it in memory. This partial index has the same predicate and is walked forwards
--    (shortest first) or backwards (longest first), so a page reads about one page of rows.
CREATE INDEX IF NOT EXISTS idx_video_assets_catalog_duration
  ON video_assets (duration_ms, id)
  WHERE status IN ('stored', 'clicked');

-- 2) Latest scan. The status header asks for the newest row of scan_runs, which keeps two
--    weeks of history (one row per scan); without an index that is a scan plus a sort.
CREATE INDEX IF NOT EXISTS idx_scan_runs_started
  ON scan_runs (started_at DESC);
