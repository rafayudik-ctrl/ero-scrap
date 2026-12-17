import test from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteD1 } from '../helpers/sqlite-d1.js';
import { CollectorRepository } from '../../apps/api/src/repositories/collector-repository.js';

const NOW = '2026-12-14T12:00:00.000Z';

function seed(db, n, { status = 'eligible', duration = 60_000, job = null } = {}) {
  const post = `Post${n}`.padEnd(8, 'x');
  db.sqlite.prepare('INSERT OR IGNORE INTO posts (id, canonical_url, title, normalized_title, discovered_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(post, `https://www.erome.com/a/${post}`, `t${n}`, `t${n}`, NOW, NOW, NOW);
  const id = String(n).padStart(32, '0');
  db.sqlite.prepare('INSERT INTO video_assets (id, post_id, source_video_id, status, duration_ms, discovered_at, uploaded_at, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, post, `src${n}`.padEnd(8, 'x'), status, duration, NOW, status === 'stored' ? NOW : null, status === 'stored' ? '2026-12-20T00:00:00.000Z' : null, NOW, NOW);
  if (job) {
    db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, created_at, updated_at)
                       VALUES (?, 'process_video', ?, ?, ?, '{}', 3, ?, ?, ?)`)
      .run(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, id, job, `process:${id}`, NOW, NOW, NOW);
  }
  return id;
}

test('queue diagnosis counts jobs and finds eligible videos without an active job', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  seed(db, 1, { job: 'pending' });          // healthy
  seed(db, 2, { job: 'retry' });            // waiting for its backoff, healthy
  seed(db, 3, { job: 'cancelled' });        // stuck: job closed
  seed(db, 4, { job: 'dead' });             // stuck: job dead, video still eligible
  seed(db, 5, { job: null });               // stuck: job never created
  seed(db, 6, { job: null, duration: 900_000 }); // not copyable (too long): ignored
  seed(db, 7, { status: 'stored', job: 'succeeded' });

  const report = await repo.diagnoseProcessQueue({ now: NOW });
  assert.equal(report.stuck, 3);
  assert.equal(report.repaired, 0);
  // Only the waiting states are counted (bounded read cost); finished jobs are not.
  assert.deepEqual(report.jobs, { pending: 1, retry: 1 });
  // The pending job and the retry whose backoff already passed are claimable.
  assert.equal((await repo.claimProcessVideoJobs({ now: NOW, limit: 2 })).length, 2);
});

test('repair re-opens or creates the jobs, bounded, and the videos become claimable', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  seed(db, 3, { job: 'cancelled' });
  seed(db, 4, { job: 'dead' });
  seed(db, 5, { job: null });

  const first = await repo.diagnoseProcessQueue({ now: NOW, repair: true, limit: 2 });
  assert.equal(first.stuck, 3);
  assert.equal(first.repaired, 2);
  const second = await repo.diagnoseProcessQueue({ now: NOW, repair: true });
  assert.equal(second.stuck, 1);
  assert.equal(second.repaired, 1);
  const third = await repo.diagnoseProcessQueue({ now: NOW, repair: true });
  assert.deepEqual([third.stuck, third.repaired], [0, 0]);

  const claimed = await repo.claimProcessVideoJobs({ now: NOW, limit: 2 });
  assert.equal(claimed.length, 2);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM job_records WHERE job_type = 'process_video'").get().n, 3);
  await assert.rejects(repo.diagnoseProcessQueue({ now: NOW, limit: 0 }), RangeError);
});

test('thousands of orphaned waiting jobs never block the queue and are removed a few per run', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  // Old jobs whose video row is gone, with the oldest available_at (they used to be claimed first).
  const insert = db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, created_at, updated_at)
                                    VALUES (?, 'process_video', ?, 'pending', ?, '{}', 0, '2026-01-01T00:00:00.000Z', ?, ?)`);
  for (let index = 0; index < 120; index += 1) {
    const ghost = `ffffffff${String(index).padStart(24, '0')}`;
    insert.run(`11111111-1111-4111-8111-${String(index).padStart(12, '0')}`, ghost, `process:${ghost}`, NOW, NOW);
  }
  const real = seed(db, 500, { job: 'pending' });

  const claimed = await repo.claimProcessVideoJobs({ now: NOW, limit: 1 });
  assert.deepEqual(claimed.map((job) => job.assetId), [real]);

  const run = await repo.diagnoseProcessQueue({ now: NOW, repair: true });
  assert.equal(run.orphansRemoved, 25);
  assert.equal((await repo.diagnoseProcessQueue({ now: NOW, repair: true, orphanLimit: 100 })).orphansRemoved, 95);
  assert.equal((await repo.diagnoseProcessQueue({ now: NOW, repair: true })).orphansRemoved, 0);
  // The healthy job was never touched.
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM job_records WHERE subject_id = ?").get(real).n, 1);
});
