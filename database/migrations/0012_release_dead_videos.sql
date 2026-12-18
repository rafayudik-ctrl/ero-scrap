-- Videos whose copy job is dead used to stay in status 'error', inside the partial index the
-- copy queue walks on every claim (~24k D1 reads per claim once hundreds had piled up).
-- Move them to 'copy_blocked' once; new dead jobs do this themselves (v0.5.13).
UPDATE video_assets
SET status = 'copy_blocked', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'error'
  AND id IN (SELECT subject_id FROM job_records WHERE job_type = 'process_video' AND status = 'dead');
