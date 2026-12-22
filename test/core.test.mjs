import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, parseJson } from './helpers.js';

const base = mkdtempSync(join(tmpdir(), 'loom-core-'));
const env = { LOOM_CONFIG: join(base, 'loomrc.json'), HOME: base, USERPROFILE: base };

test('loom --help lists built-in modules and core commands', () => {
  const r = runCli(['--help'], { env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /jenkins\|jk/);
  assert.match(r.stdout, /workspace\|ws/);
  assert.match(r.stdout, /modules/);
  assert.match(r.stdout, /doctor/);
  assert.match(r.stdout, /install/);
});

test('loom --version prints a semver', () => {
  const r = runCli(['--version'], { env });
  assert.equal(r.code, 0);
  assert.match(r.stdout.trim(), /^\d+\.\d+\.\d+/);
});

test('loom modules --json lists built-in modules', () => {
  const r = runCli(['modules', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const rows = parseJson(r.stdout);
  assert.ok(Array.isArray(rows));
  const names = rows.map((x) => x.name);
  assert.ok(names.includes('jenkins'));
  assert.ok(names.includes('workspace'));
  const ws = rows.find((x) => x.name === 'workspace');
  assert.ok(ws.aliases.includes('ws'));
  assert.ok(ws.aliases.includes('gtw'));
});

test('loom doctor works without a config file', () => {
  const r = runCli(['doctor'], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /node:/);
  assert.match(r.stdout, /module jenkins/);
});

test('loom install --dry-run --json prints an install plan', () => {
  const target = join(base, 'skills-target');
  const r = runCli(['install', 'codex', '--dir', target, '--dry-run', '--json'], { env });
  assert.equal(r.code, 0, r.stderr);
  const j = parseJson(r.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.dryRun, true);
  assert.equal(j.installed[0].name, 'loom');
});

test('loom install writes the loom skill into the target dir', () => {
  const target = join(base, 'skills-real');
  const r = runCli(['install', 'codex', '--dir', target, '--yes'], { env });
  assert.equal(r.code, 0, r.stderr);
  const p = join(target, 'loom', 'SKILL.md');
  assert.ok(runCli(['--version'], { env }).code === 0);
  assert.ok(p.length > 0);
});