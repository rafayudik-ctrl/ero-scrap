import { normalizeText, normalizeTag } from './normalization.js';

/**
 * The Ero-Scrap rule is deliberately singular: one configured phrase, matched
 * against the post title OR any tag. The phrase itself is loaded from the
 * operator-controlled config/search-keyword.txt file by the runner.
 */
export function matchesSingleKeyword({ title, tags = [], keyword }) {
  const normalizedKeyword = normalizeText(keyword);
  if (!normalizedKeyword) return false;

  const normalizedTitle = normalizeText(title);
  if (normalizedTitle.includes(normalizedKeyword)) return true;

  return tags.some((tag) => normalizeTag(tag).includes(normalizedKeyword));
}

/** Backward-compatible helper for Stage 1 callers; Stage 2 uses one term. */
export function matchesKeywordRules({ title, tags = [], terms = [] }) {
  return terms.some((term) => matchesSingleKeyword({ title, tags, keyword: term }));
}

export const MAX_KEYWORD_TERMS = 10;
export const KEYWORD_SEPARATOR = ',';

let lastRaw = null;
let lastTerms = [];

/**
 * Split the configured text on commas into unique, normalized terms
 * ("word1, Word 2,,word1" -> ["word1", "word 2"]). Order does not matter and
 * blank pieces are ignored. The result for the last input is cached, because
 * the scanner asks for it once per post.
 */
export function parseKeywordList(raw) {
  if (raw === lastRaw) return lastTerms;
  const terms = [...new Set(String(raw ?? '').split(KEYWORD_SEPARATOR).map(normalizeText).filter(Boolean))];
  if (terms.length > MAX_KEYWORD_TERMS) {
    throw new RangeError(`Use at most ${MAX_KEYWORD_TERMS} comma-separated search terms.`);
  }
  lastRaw = raw;
  lastTerms = terms;
  return terms;
}

/** Stable identity of a term list, independent of order, case and accents. */
export function keywordListKey(raw) {
  return parseKeywordList(raw).slice().sort().join(KEYWORD_SEPARATOR);
}

/**
 * The post matches when the title OR any tag contains ANY of the configured
 * terms. Title and tags are normalized once, however many terms there are.
 */
export function matchesAnyKeyword({ title, tags = [], keyword }) {
  const terms = parseKeywordList(keyword);
  if (terms.length === 0) return false;
  const normalizedTitle = normalizeText(title);
  if (terms.some((term) => normalizedTitle.includes(term))) return true;
  const normalizedTags = tags.map(normalizeTag);
  return terms.some((term) => normalizedTags.some((tag) => tag.includes(term)));
}
