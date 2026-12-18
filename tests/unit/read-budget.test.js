import test from 'node:test';
import assert from 'node:assert/strict';
import { createSqliteD1 } from '../helpers/sqlite-d1.js';
import { CollectorRepository } from '../../apps/api/src/repositories/collector-repository.js';
import { listCatalogItems } from '../../apps/api/src/repositories/catalog-repository.js';
import { meterD1 } from '../../apps/api/src/lib/d1-meter.js';
import { D1_QUOTA_CODE, databaseFailure, isD1QuotaError } from '../../apps/api/src/lib/d1-limits.js';
import { CollectorApiClient } from '../../apps/runner/src/clients/collector-api-client.js';
import worker from '../../apps/api/src/index.js';

const NOW = '2026-12-17T12:00:00.000Z';
const FUTURE = '2026-12-20T00:00:00.000Z';

function seedStored(db, count) {
  const post = db.sqlite.prepare('INSERT INTO posts (id, canonical_url, title, normalized_title, discovered_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const asset = db.sqlite.prepare(`INSERT INTO video_assets (id, post_id, source_video_id, status, duration_ms, discovered_at, uploaded_at, expires_at, created_at, updated_at)
                                   VALUES (?, ?, ?, 'stored', ?, ?, ?, ?, ?, ?)`);
  for (let i = 0; i < count; i += 1) {
    const pid = `Post${i}`.padEnd(8, 'x');
    post.run(pid, `https://www.erome.com/a/${pid}`, `t${i}`, `t${i}`, NOW, NOW, NOW);
    asset.run(String(i).padStart(32, '0'), pid, `src${i}`.padEnd(8, 'x'), 1000 + i * 10, `2026-12-17T10:${String(i % 60).padStart(2, '0')}:00.000Z`, NOW, FUTURE, NOW, NOW);
  }
}

test('quota errors are recognised through nested causes and get one stable code', async () => {
  assert.equal(isD1QuotaError(new Error('D1_ERROR: Exceeded maximum daily read limit')), true);
  assert.equal(isD1QuotaError(new Error('outer', { cause: new Error('rows read limit reached') })), true);
  assert.equal(isD1QuotaError(new Error('no such table: posts')), false);
  const quota = databaseFailure(new Error('daily read limit exceeded'), 'open_failed', 'x');
  assert.equal(quota.status, 503);
  assert.equal((await quota.json()).error.code, D1_QUOTA_CODE);
  assert.equal((await databaseFailure(new Error('boom'), 'open_failed', 'x').json()).error.code, 'open_failed');
});

test('open, catalog and thumbnail routes say when D1 is out of allowance', async () => {
  const quotaDb = { prepare() { throw new Error('D1_ERROR: Exceeded maximum daily read limit'); }, batch() {} };
  const env = { APP_ENV: 'development', DEV_AUTH_BYPASS: 'true', WEB_ORIGIN: 'https://site.example', DB: quotaDb };
  const id = 'a'.repeat(32);
  const open = await worker.fetch(new Request(`https://api.example/api/catalog/${id}/open`, {
    method: 'POST', headers: { Origin: 'https://site.example' },
  }), env);
  assert.equal(open.status, 503);
  assert.equal((await open.json()).error.code, D1_QUOTA_CODE);

  const catalog = await worker.fetch(new Request('https://api.example/api/catalog'), env);
  assert.equal((await catalog.json()).error.code, D1_QUOTA_CODE);

  // Other database failures keep their own code.
  const broken = { ...env, DB: { prepare() { throw new Error('no such table: video_assets'); }, batch() {} } };
  const other = await worker.fetch(new Request(`https://api.example/api/catalog/${id}/open`, {
    method: 'POST', headers: { Origin: 'https://site.example' },
  }), broken);
  assert.equal((await other.json()).error.code, 'open_failed');
});

test('the D1 meter adds rows read/written from all(), run() and batch()', async () => {
  const meta = (read, written) => ({ rows_read: read, rows_written: written });
  const fake = {
    prepare: () => ({
      bind() { return this; },
      async all() { return { results: [], meta: meta(10, 0) }; },
      async run() { return { meta: meta(2, 3) }; },
      async first() { return null; },
    }),
    async batch(statements) { return statements.map(() => ({ meta: meta(5, 1) })); },
  };
  const { db, usage } = meterD1(fake);
  await db.prepare('x').bind(1).all();
  await db.prepare('y').run();
  await db.batch([db.prepare('a'), db.prepare('b')]);
  assert.deepEqual(usage, { rowsRead: 22, rowsWritten: 5 });
});

test('the internal API reports the rows used and the runner client sums them per operation', async () => {
  const db = createSqliteD1();
  const original = db.prepare;
  // Stand-in for D1's meta: one row read per statement.
  db.prepare = (sql) => {
    const statement = original(sql);
    const all = statement.all;
    statement.all = async () => ({ ...(await all()), meta: { rows_read: 7, rows_written: 0 } });
    return statement;
  };
  const response = await worker.fetch(new Request('https://api.example/internal/collector', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${'t'.repeat(40)}` },
    body: JSON.stringify({ operation: 'scan.seen.get', payload: { keywordKey: 'a'.repeat(16) } }),
  }), { DB: db, RUNNER_API_TOKEN: 't'.repeat(40) });
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.d1.rowsRead, 7);

  const client = new CollectorApiClient({
    endpoint: 'https://x.example/internal/collector', token: 't'.repeat(40),
    fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }),
  });
  await client.getSeenPosts('a'.repeat(16));
  await client.getSeenPosts('a'.repeat(16));
  const summary = client.usageSummary();
  assert.equal(summary.rowsRead, 14);
  assert.equal(summary.heaviest[0].calls, 2);
});

test('queue diagnosis reads a bounded number of jobs however many orphans exist', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  const insert = db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, created_at, updated_at)
                                    VALUES (?, 'process_video', ?, 'pending', ?, '{}', 0, ?, ?, ?)`);
  db.sqlite.exec('BEGIN');
  for (let i = 0; i < 1200; i += 1) {
    const id = `ffffffff${String(i).padStart(24, '0')}`;
    insert.run(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, id, `process:${id}`, NOW, NOW, NOW);
  }
  db.sqlite.exec('COMMIT');
  const report = await repo.diagnoseProcessQueue({ now: NOW });
  assert.equal(report.jobs.pending, 300, 'capped: "at least 300"');
});

test('duration orders walk the duration index: no sort of the whole catalog, same results', async () => {
  const db = createSqliteD1();
  seedStored(db, 60);
  for (const [order, direction] of [['longest', 'DESC'], ['shortest', 'ASC']]) {
    db.log.length = 0;
    const page = await listCatalogItems(db, { limit: 10, order });
    const plan = db.sqlite.prepare(`EXPLAIN QUERY PLAN ${db.log[0].sql}`).all(...db.log[0].params).map((row) => row.detail).join(' | ');
    assert.match(plan, /idx_video_assets_catalog_duration/u);
    assert.doesNotMatch(plan, /TEMP B-TREE/u);
    const expected = db.sqlite.prepare(`SELECT duration_ms FROM video_assets ORDER BY duration_ms ${direction} LIMIT 10`).all().map((row) => row.duration_ms);
    assert.deepEqual(page.items.map((item) => item.durationMs), expected);
    // Keyset pagination keeps working on the new index.
    const next = await listCatalogItems(db, { limit: 10, order, cursor: page.nextCursor });
    assert.equal(next.items.length, 10);
    assert.notEqual(next.items[0].id, page.items[0].id);
  }
});

test('before migration 0011 the duration orders still answer (planner fallback)', async () => {
  const db = createSqliteD1();
  seedStored(db, 12);
  db.sqlite.exec('DROP INDEX idx_video_assets_catalog_duration');
  const page = await listCatalogItems(db, { limit: 5, order: 'longest' });
  assert.equal(page.items.length, 5);
  assert.ok(page.items[0].durationMs >= page.items[4].durationMs);
});

test('the latest scan is read through the started_at index', () => {
  const db = createSqliteD1();
  const plan = db.sqlite.prepare('EXPLAIN QUERY PLAN SELECT id FROM scan_runs ORDER BY started_at DESC LIMIT 1').all().map((row) => row.detail).join(' | ');
  assert.match(plan, /idx_scan_runs_started/u);
  assert.doesNotMatch(plan, /TEMP B-TREE/u);
});

test('a dead copy job releases its video from the claimable set; failed-but-retrying ones stay', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  seedStored(db, 2);
  db.sqlite.exec("UPDATE video_assets SET status = 'processing', uploaded_at = NULL, expires_at = NULL");
  const ins = db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, lease_token, leased_at, lease_expires_at, created_at, updated_at)
    VALUES (?, 'process_video', ?, 'leased', ?, '{}', ?, ?, ?, ?, ?, ?, ?)`);
  const a = String(0).padStart(32, '0'); const b = String(1).padStart(32, '0');
  const tok = 'a'.repeat(32);
  ins.run('00000000-0000-4000-8000-000000000001', a, `process:${a}`, 8, NOW, tok, NOW, FUTURE, NOW, NOW);
  ins.run('00000000-0000-4000-8000-000000000002', b, `process:${b}`, 1, NOW, tok, NOW, FUTURE, NOW, NOW);
  await repo.failProcessVideoJob({ jobId: '00000000-0000-4000-8000-000000000001', assetId: a, leaseToken: tok, attempts: 8, errorCode: 'x', now: NOW });
  await repo.failProcessVideoJob({ jobId: '00000000-0000-4000-8000-000000000002', assetId: b, leaseToken: tok, attempts: 1, errorCode: 'x', now: NOW });
  const status = (id) => db.sqlite.prepare('SELECT status FROM video_assets WHERE id = ?').get(id).status;
  assert.equal(status(a), 'copy_blocked');
  assert.equal(status(b), 'error');
});

test('claim cost does not grow with the backlog: it stops at LIMIT through the due index', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  seedStored(db, 400);
  db.sqlite.exec("UPDATE video_assets SET status = 'eligible', uploaded_at = NULL, expires_at = NULL, duration_ms = 60000");
  const ins = db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, created_at, updated_at)
    VALUES (?, 'process_video', ?, 'pending', ?, '{}', 0, ?, ?, ?)`);
  for (let i = 0; i < 400; i += 1) {
    const id = String(i).padStart(32, '0');
    const at = new Date(Date.parse(NOW) - (400 - i) * 60_000).toISOString(); // job 399 is the newest
    ins.run(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, id, `process:${id}`, at, at, at);
  }
  db.log.length = 0;
  const claimed = await repo.claimProcessVideoJobs({ now: NOW, limit: 1 });
  assert.equal(claimed[0].assetId, String(399).padStart(32, '0'), 'newest waiting job first');
  const claim = db.log.find((entry) => /UPDATE job_records/u.test(entry.sql));
  assert.match(claim.sql, /idx_jobs_process_due/u);
  const inner = claim.sql.slice(claim.sql.indexOf('SELECT j.id'), claim.sql.indexOf('RETURNING'));
  const plan = db.sqlite.prepare(`EXPLAIN QUERY PLAN ${inner.replace(/\)\s*$/u, '')}`).all(NOW, '2026-12-01T00:00:00.000Z', NOW, 1).map((row) => row.detail).join(' | ');
  assert.match(plan, /idx_jobs_process_due/u);
  assert.doesNotMatch(plan, /TEMP B-TREE/u);
});

test('claim falls back to the old query before migration 0013', async () => {
  const db = createSqliteD1();
  const repo = new CollectorRepository(db);
  seedStored(db, 1);
  db.sqlite.exec("UPDATE video_assets SET status = 'eligible', uploaded_at = NULL, expires_at = NULL, duration_ms = 60000");
  const id = String(0).padStart(32, '0');
  db.sqlite.prepare(`INSERT INTO job_records (id, job_type, subject_id, status, idempotency_key, payload_json, attempts, available_at, created_at, updated_at)
    VALUES ('00000000-0000-4000-8000-000000000001', 'process_video', ?, 'pending', ?, '{}', 0, ?, ?, ?)`).run(id, `process:${id}`, NOW, NOW, NOW);
  db.sqlite.exec('DROP INDEX idx_jobs_process_due');
  assert.equal((await repo.claimProcessVideoJobs({ now: NOW, limit: 1 })).length, 1);
});
