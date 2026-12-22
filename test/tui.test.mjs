import test from 'node:test';
import assert from 'node:assert/strict';
import { dispWidth, stripAnsi, truncDisp, padEndDisp, orderJobsByFavoriteAndRecent } from '../src/modules/jenkins/tui.js';

test('dispWidth counts CJK as 2 columns and ignores ANSI colors', () => {
  assert.equal(dispWidth('abc'), 3);
  assert.equal(dispWidth('你好'), 4);
  assert.equal(dispWidth('\x1b[31m你好\x1b[0m'), 4);
  assert.equal(stripAnsi('\x1b[32mok\x1b[0m'), 'ok');
});

test('truncDisp truncates by display width and adds an ellipsis', () => {
  const s = truncDisp('你好世界abc', 5);
  assert.equal(dispWidth(s), 5);
  assert.ok(s.endsWith('…'));
  assert.equal(truncDisp('abc', 5), 'abc');
  assert.equal(stripAnsi(truncDisp('abcdef', 4)), 'abc…');
});

test('padEndDisp pads to the requested display width and never overflows', () => {
  assert.equal(dispWidth(padEndDisp('你好', 10)), 10);
  assert.equal(dispWidth(padEndDisp('a', 4)), 4);
  assert.equal(dispWidth(padEndDisp('你好世界你好世界', 6)), 6);
});

test('orderJobsByFavoriteAndRecent: favorites first, then recent by recency, then others', () => {
  const jobs = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }];
  const out = orderJobsByFavoriteAndRecent(jobs, ['d'], ['c', 'e']).map((j) => j.name);
  assert.deepEqual(out, ['d', 'c', 'e', 'a', 'b']);
});

test('orderJobsByFavoriteAndRecent tolerates missing favorites/recent', () => {
  const jobs = [{ name: 'a' }, { name: 'b' }];
  assert.deepEqual(orderJobsByFavoriteAndRecent(jobs, null, undefined).map((j) => j.name), ['a', 'b']);
});