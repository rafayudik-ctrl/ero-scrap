import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesAnyKeyword, parseKeywordList, keywordListKey } from '../../packages/domain/src/keywords.js';

test('a comma-separated list matches when the title or a tag contains ANY term', () => {
  const keyword = 'Praia, café da manhã ,  ';
  assert.deepEqual(parseKeywordList(keyword), ['praia', 'cafe da manha']);
  assert.equal(matchesAnyKeyword({ title: 'Dia de PRAIA', tags: [], keyword }), true);
  assert.equal(matchesAnyKeyword({ title: 'x', tags: ['#Cafe da Manhã bom'], keyword }), true);
  assert.equal(matchesAnyKeyword({ title: 'montanha', tags: ['rio'], keyword }), false);
});

test('a single term behaves as before, and empty or blank lists never match', () => {
  assert.equal(matchesAnyKeyword({ title: 'Example Phrase here', keyword: 'example phrase' }), true);
  assert.equal(matchesAnyKeyword({ title: 'anything', keyword: '' }), false);
  assert.equal(matchesAnyKeyword({ title: 'anything', keyword: ' , ,' }), false);
});

test('the list identity ignores order, case, accents, blanks and duplicates', () => {
  assert.equal(keywordListKey('B, a ,A,,Á'), keywordListKey('a,b'));
  assert.notEqual(keywordListKey('a,b'), keywordListKey('a,b,c'));
});

test('more than 10 terms is rejected', () => {
  assert.throws(() => parseKeywordList(Array.from({ length: 11 }, (_, i) => `t${i}`).join(',')), RangeError);
});
