/**
 * D1 free-plan limits (5M rows read and 100k rows written per UTC day).
 *
 * When a limit is exhausted every D1 query fails until 00:00 UTC. Without this helper
 * the site only showed "open_failed" / missing thumbnails, which looks like a bug. The
 * helpers below recognise that failure and answer with one clear, stable error code.
 */
import { errorResponse } from './http.js';

export const D1_QUOTA_CODE = 'd1_quota_exceeded';
export const D1_QUOTA_MESSAGE =
  'O limite diário gratuito do banco de dados (D1) foi atingido. Ele volta após 00:00 UTC (21:00 em Brasília).';

// Wording seen from D1/Workers when a daily allowance is used up. Matching is deliberately
// loose (the exact text is not a stable contract) but requires a limit-like word.
const QUOTA_PATTERN = /(exceed|exhaust|reached|over)[^.]{0,60}(limit|quota)|(limit|quota)[^.]{0,60}(exceed|exhaust|reached)|daily (read|write|row)/iu;

/** True when the error (or one of its causes) says a D1 allowance was exhausted. */
export function isD1QuotaError(error) {
  let current = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    if (QUOTA_PATTERN.test(String(current?.message ?? ''))) return true;
    current = current.cause;
  }
  return false;
}

/**
 * Error response for a failed database call: the quota code when D1 is out of allowance,
 * otherwise the route's own code. Both are 503, so callers keep the same status.
 */
export function databaseFailure(error, fallbackCode, fallbackMessage, extraHeaders = {}) {
  if (isD1QuotaError(error)) {
    return errorResponse(D1_QUOTA_CODE, D1_QUOTA_MESSAGE, 503, { 'Retry-After': '3600', ...extraHeaders });
  }
  return errorResponse(fallbackCode, fallbackMessage, 503, extraHeaders);
}
