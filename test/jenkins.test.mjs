import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCliAsync, parseJson } from './helpers.js';
import { startMockJenkins } from './mock-jenkins.js';

let mock;
let env;

before(async () => {
  mock = await startMockJenkins();
  const base = mkdtempSync(join(tmpdir(), 'loom-jk-'));
  env = { LOOM_CONFIG: join(base, 'loomrc.json'), HOME: base, USERPROFILE: base };
});

after(async () => {
  await mock.close();
});

test('jk whoami before login fails with a helpful message', async () => {
  const r = await runCliAsync(['jk', 'whoami'], { env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /loom jk init/);
});

test('jk init rejects a wrong token', async () => {
  const r = await runCliAsync(['jk', 'init', '-u', 'alice', '-t', 'wrong-token', '--url', mock.url], { env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /认证失败|登录验证失败/);
});

test('jk init saves credentials into ~/.loomrc → modules.jenkins', async () => {
  const r = await runCliAsync(['jk', 'init', '-u', 'alice', '-t', 'test-token-123', '--url', mock.url], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /已登录/);
  const cfg = JSON.parse(readFileSync(env.LOOM_CONFIG, 'utf8'));
  assert.equal(cfg.modules.jenkins.user, 'alice');
  assert.equal(cfg.modules.jenkins.token, 'test-token-123');
  assert.equal(cfg.modules.jenkins.url, mock.url);
});

test('jk -i is a shortcut for jk init (flags pass through, url comes from config)', async () => {
  const r = await runCliAsync(['jk', '-i', '-u', 'alice', '-t', 'test-token-123'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /已登录/);
});
test('jk whoami --json reports the logged in user', async () => {
  const r = await runCliAsync(['jk', 'whoami', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.user, 'alice');
});

test('jk jobs --json lists nested folder jobs', async () => {
  const r = await runCliAsync(['jk', 'jobs', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const jobs = parseJson(r.stdout);
  const names = jobs.map((j) => j.name);
  assert.ok(names.includes('demo-app'));
  assert.ok(names.includes('folder-a/build-job'));
  assert.ok(names.includes('folder-a/sub/deep-job'));
});

test('jk jobs filters by keyword', async () => {
  const r = await runCliAsync(['jk', 'jobs', 'deep'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /folder-a\/sub\/deep-job/);
  assert.doesNotMatch(r.stdout, /demo-app/);
});

test('jk params --json shows parameter definitions', async () => {
  const r = await runCliAsync(['jk', 'params', 'param-job', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.deepEqual(j.parameters.map((p) => p.name), ['env', 'note']);
  assert.deepEqual(j.parameters[0].choices, ['test', 'prod']);
});

test('jk build -w waits for completion and reports SUCCESS', async () => {
  const r = await runCliAsync(['jk', 'build', 'demo-app', '-w', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.job, 'demo-app');
  assert.equal(j.result, 'SUCCESS');
  assert.ok(j.buildNumber >= 1);
});

test('jk status -q prints the bare result', async () => {
  const r = await runCliAsync(['jk', 'status', 'demo-app', '-q'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'SUCCESS');
});

test('jk log prints console text', async () => {
  const r = await runCliAsync(['jk', 'log', 'demo-app'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Finished: SUCCESS/);
});

test('jk build passes parameters (incl. URL-encoded values)', async () => {
  const r = await runCliAsync(['jk', 'build', 'param-job', '-p', 'env=prod', '-p', 'note=hello world&x=1', '-w', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.result, 'SUCCESS');
  const builds = mock.state.buildsByJob.get('param-job');
  assert.equal(builds[builds.length - 1].params.env, 'prod');
  assert.equal(builds[builds.length - 1].params.note, 'hello world&x=1');
});

test('jk build without -p falls back to buildWithParameters for parameterised jobs', async () => {
  const r = await runCliAsync(['jk', 'build', 'param-job', '-w', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.result, 'SUCCESS');
});

test('jk build -w exits with code 1 when the build result is not SUCCESS', async () => {
  const r = await runCliAsync(['jk', 'build', 'failed-job', '-w'], { env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /FAILURE/);
});

test('jk build -f streams progressive console output', async () => {
  const r = await runCliAsync(['jk', 'build', 'demo-app', '-f'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Running demo-app/);
  assert.match(r.stdout, /Finished: SUCCESS/);
});

test('jk status on an unknown job exits with code 3', async () => {
  const r = await runCliAsync(['jk', 'status', 'does-not-exist'], { env });
  assert.equal(r.code, 3);
});

test('jk status --json on unknown job returns { ok:false }', async () => {
  const r = await runCliAsync(['jk', 'status', 'does-not-exist', '--json'], { env });
  assert.equal(r.code, 3);
  const j = parseJson(r.stdout);
  assert.equal(j.ok, false);
});

test('jk api returns raw JSON', async () => {
  const r = await runCliAsync(['jk', 'api', '/whoAmI/api/json'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).name, 'alice');
});

test('jk build without a job fails fast in non-interactive mode', async () => {
  const r = await runCliAsync(['jk', 'build'], { env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /用法|任务/);
});

test('global --no-interactive is accepted and keeps plain output', async () => {
  const r = await runCliAsync(['jk', 'jobs', 'demo', '--no-interactive'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /demo-app/);
});
test('jk doctor --json passes after init', async () => {
  const r = await runCliAsync(['jk', 'doctor', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.ok, true);
});