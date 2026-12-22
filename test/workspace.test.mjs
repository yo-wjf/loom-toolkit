import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, parseJson, GTW_BIN } from './helpers.js';

const base = mkdtempSync(join(tmpdir(), 'loom-ws-'));
const home = join(base, 'home');
const worktreeRoot = join(base, 'worktree');
const repos = join(base, 'repos');
mkdirSync(home, { recursive: true });
mkdirSync(repos, { recursive: true });

const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });

// 准备一个本地 bare 仓库当作远端
const bare = join(repos, 'service-a.git');
const seed = join(base, 'seed');
git(['init', '--bare', '-b', 'main', bare]);
git(['init', '-b', 'main', seed]);
writeFileSync(join(seed, 'README.md'), '# service-a\n');
git(['-C', seed, 'add', '-A']);
git(['-C', seed, '-c', 'user.email=test@example.com', '-c', 'user.name=loom test', 'commit', '-m', 'init']);
git(['-C', seed, 'remote', 'add', 'origin', bare]);
git(['-C', seed, 'push', '-u', 'origin', 'main']);
git(['-C', bare, 'symbolic-ref', 'HEAD', 'refs/heads/main']);

const cfgPath = join(base, 'loomrc.json');
writeFileSync(
  cfgPath,
  JSON.stringify({
    version: 1,
    modules: {
      workspace: {
        worktreeRoot,
        defaultBranch: 'main',
        cloneUrls: [repos.replace(/\\/g, '/')],
      },
    },
  })
);
const env = { LOOM_CONFIG: cfgPath, HOME: home, USERPROFILE: home };

test('ws list --json is an empty array before any workspace exists', () => {
  const r = runCli(['ws', 'list', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(parseJson(r.stdout), []);
});

test('ws add creates an independent clone and index entry', () => {
  const r = runCli(['ws', 'add', 'service-a', 'feat/demo', '-d', 'demo requirement', '--no-init'], { env });
  assert.equal(r.code, 0, r.stderr);
  const wt = join(worktreeRoot, 'feat_demo', 'service-a');
  assert.ok(existsSync(wt), 'worktree dir should exist');
  assert.equal(git(['-C', wt, 'rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'feat/demo');
});

test('ws list --json lists the workspace', () => {
  const r = runCli(['ws', 'list', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const list = parseJson(r.stdout);
  assert.equal(list.length, 1);
  assert.equal(list[0].branch, 'feat/demo');
  assert.deepEqual(list[0].services, ['service-a']);
  assert.equal(list[0].description, 'demo requirement');
});

test('ws info resolves a keyword against description', () => {
  const r = runCli(['ws', 'info', 'requirement', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.branch, 'feat/demo');
});

test('ws status --no-fetch reports service git state', () => {
  const r = runCli(['ws', 'status', 'demo', '--no-fetch', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.branch, 'feat/demo');
  assert.equal(j.services[0].service, 'service-a');
  assert.equal(j.services[0].currentBranch, 'feat/demo');
});

test('legacy gtw bin maps to the workspace module (gtw list -q)', () => {
  const r = runCli(['list', '-q'], { env, bin: GTW_BIN });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), join(worktreeRoot, 'feat_demo'));
});

test('legacy gtw bin with --json produces parseable JSON only', () => {
  const r = runCli(['list', '--json'], { env, bin: GTW_BIN });
  assert.equal(r.code, 0, r.stderr);
  const list = parseJson(r.stdout);
  assert.equal(list[0].branch, 'feat/demo');
});

test('ws add without a description fails in non-interactive mode', () => {
  const r = runCli(['ws', 'add', 'service-a', 'feat/no-desc'], { env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /描述|-d|--description/);
});

test('ws prune --yes removes the workspace', () => {
  const r = runCli(['ws', 'prune', 'demo', '--yes'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(existsSync(join(worktreeRoot, 'feat_demo')), false);
  const after = runCli(['ws', 'list', '--json'], { env });
  assert.deepEqual(parseJson(after.stdout), []);
});