import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LOOM_BIN = join(ROOT, 'bin', 'loom.js');
export const GTW_BIN = join(ROOT, 'bin', 'gtw.js');

/** 清掉宿主环境里的 GTW_* / LOOM_* 变量，避免污染测试 */
export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('GTW_') || k.startsWith('LOOM_')) delete env[k];
  }
  return { ...env, ...extra };
}

export function runCli(args, { env = {}, bin = LOOM_BIN, input } = {}) {
  const res = spawnSync(process.execPath, [bin, ...args], {
    env: cleanEnv(env),
    encoding: 'utf8',
    input,
    timeout: 120000,
  });
  return {
    code: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error,
  };
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`not valid JSON: ${e.message}\n---\n${text}`);
  }
}
const pExecFile = promisify(execFile);

/** 异步版：测试里 mock server 与测试跑在同一进程时用（spawnSync 会阻塞事件循环导致 mock 无法响应） */
export async function runCliAsync(args, { env = {}, bin = LOOM_BIN, input } = {}) {
  try {
    const { stdout, stderr } = await pExecFile(process.execPath, [bin, ...args], {
      env: cleanEnv(env),
      encoding: 'utf8',
      timeout: 120000,
      input,
    });
    return { code: 0, stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (e) {
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? String(e.message ?? e),
    };
  }
}