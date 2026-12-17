/**
 * Counts how many D1 rows a request reads and writes.
 *
 * D1 reports `meta.rows_read` / `meta.rows_written` on every `all()`, `run()` and
 * `batch()` result. Wrapping the binding adds those numbers up without changing any
 * query, so the runner can print "this run read N rows" and the heaviest operation
 * becomes visible in the logs instead of being guessed from the dashboard.
 *
 * The wrapper exposes only what the repositories use (prepare/bind/all/run/first/batch)
 * and costs a few additions per query. `first()` is passed through unmetered because it
 * returns no `meta`.
 */

function addMeta(usage, meta) {
  usage.rowsRead += Number(meta?.rows_read ?? 0) || 0;
  usage.rowsWritten += Number(meta?.rows_written ?? 0) || 0;
}

/** @returns {{ db: object, usage: { rowsRead: number, rowsWritten: number } }} */
export function meterD1(db) {
  const usage = { rowsRead: 0, rowsWritten: 0 };
  const raw = new WeakMap(); // wrapped statement -> real statement (needed by batch)

  const wrap = (statement) => {
    const wrapped = {
      bind: (...values) => wrap(statement.bind(...values)),
      all: async (...args) => {
        const result = await statement.all(...args);
        addMeta(usage, result?.meta);
        return result;
      },
      run: async (...args) => {
        const result = await statement.run(...args);
        addMeta(usage, result?.meta);
        return result;
      },
      first: (...args) => statement.first(...args),
      raw: (...args) => statement.raw(...args),
    };
    raw.set(wrapped, statement);
    return wrapped;
  };

  const metered = {
    prepare: (sql) => wrap(db.prepare(sql)),
    batch: async (statements) => {
      const results = await db.batch(statements.map((statement) => raw.get(statement) ?? statement));
      if (Array.isArray(results)) for (const result of results) addMeta(usage, result?.meta);
      return results;
    },
  };
  return { db: metered, usage };
}
