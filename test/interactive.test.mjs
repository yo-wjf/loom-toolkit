import test from 'node:test';
import assert from 'node:assert/strict';
import { filterJobs, toJobChoice, suggestJobs, canUseInteractive } from '../src/modules/jenkins/interactive.js';

const jobs = [
  { name: '后端/meeting/pro', color: 'blue', url: 'http://x/job/1' },
  { name: '后端/meeting/test', color: 'red_anime', url: 'http://x/job/2' },
  { name: '后端/meetingsummary/pro', color: 'grey', url: 'http://x/job/3' },
  { name: '前端/web/pro', color: 'yellow', url: 'http://x/job/4' },
];

test('filterJobs filters by substring ignoring case and trims keyword', () => {
  assert.equal(filterJobs(jobs, 'MEETING').length, 3);
  assert.equal(filterJobs(jobs, 'meeting summary'.replace(' ', '')).length, 1);
  assert.equal(filterJobs(jobs, '').length, 4);
  assert.equal(filterJobs(jobs, ' nothing ').length, 0);
});

test('toJobChoice exposes name as value and keeps status label in title/search', () => {
  const c = toJobChoice(jobs[1]);
  assert.equal(c.value, '后端/meeting/test');
  assert.ok(c.title.includes('后端/meeting/test'));
  assert.ok(c.title.includes('失败·构建中'));
  assert.ok(c.search.includes('meeting'));
});

test('suggestJobs filters choices by typed input (case-insensitive)', () => {
  const choices = jobs.map(toJobChoice);
  assert.equal(suggestJobs('', choices).length, 4);
  assert.equal(suggestJobs('summary', choices).length, 1);
  assert.equal(suggestJobs('PRO', choices).length, 3);
  assert.equal(suggestJobs('zzz', choices).length, 0);
});

test('canUseInteractive is false when not a TTY / json / quiet / interactive disabled', () => {
  const base = { json: false, quiet: false, interactive: true };
  assert.equal(canUseInteractive(base), false); // 测试进程 stdout/stdin 不是 TTY
  assert.equal(canUseInteractive({ ...base, interactive: false }), false);
  assert.equal(canUseInteractive({ ...base, json: true }), false);
  assert.equal(canUseInteractive({ ...base, quiet: true }), false);
});