-- Copy-queue claim in O(claimed). Before, every claim read every copyable video and its job
-- (about 24,000 D1 rows per call once a backlog existed) to sort them and keep one.
-- This partial index lists the waiting jobs by due time, so the claim walks it from the
-- newest end and stops at LIMIT. Only waiting jobs are in it; finished ones cost nothing.
CREATE INDEX IF NOT EXISTS idx_jobs_process_due
  ON job_records (available_at, id)
  WHERE job_type = 'process_video' AND status IN ('pending', 'retry', 'leased');
