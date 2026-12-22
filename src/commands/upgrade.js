import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { execa } from 'execa';
import { cliError, ExitCode, info, success, warn, dryRunNotice, jsonResult } from '../core/logger.js';
import { getGlobalOptions, withErrorHandling } from '../core/run.js';
import { isNonInteractive } from '../core/config.js';
import { askConfirm } from '../core/prompt.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(readFileSync(join(HERE, '..', '..', 'package.json'), 'utf8'));
const PACKAGE_NAME = PKG.name;
const FETCH_TIMEOUT_MS = 10000;
const DEFAULT_REGISTRY = 'https://registry.npmjs.org/';

function compareSemver(a, b) {
  const norm = (v) => String(v).replace(/^v/, '').split('-')[0];
  const pa = norm(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = norm(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

async function fetchLatestVersion(registry) {
  const base = registry.endsWith('/') ? registry : registry + '/';
  const url = `${base}${PACKAGE_NAME.replace('/', '%2F')}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw cliError(`查询 ${url} 失败: HTTP ${res.status}`, ExitCode.SystemError);
    const data = await res.json();
    const latest = data['dist-tags'] && data['dist-tags'].latest;
    if (!latest) throw cliError('registry 响应缺少 dist-tags.latest', ExitCode.SystemError);
    return latest;
  } catch (err) {
    if (err.name === 'AbortError') throw cliError(`查询 ${url} 超时(${FETCH_TIMEOUT_MS}ms)`, ExitCode.SystemError);
    if (err.exitCode !== undefined) throw err;
    throw cliError(`查询 ${url} 失败: ${err.message}`, ExitCode.SystemError);
  } finally {
    clearTimeout(timer);
  }
}

export function registerUpgradeCommand(program) {
  program
    .command('upgrade')
    .description('检查 registry 上是否有新版 loom，并执行 npm install -g 升级')
    .option('--check', '只检查不升级')
    .option('--registry <url>', '覆盖默认 registry（默认 https://registry.npmjs.org/，也可用 LOOM_UPGRADE_REGISTRY）')
    .action(async (opts, cmd) => {
      const global = getGlobalOptions(cmd);
      await withErrorHandling(async () => {
        const registry = (opts.registry || process.env.LOOM_UPGRADE_REGISTRY || DEFAULT_REGISTRY).trim();
        const current = PKG.version;
        info(`当前版本: ${current}`);
        info(`查询 registry: ${registry}`);
        const latest = await fetchLatestVersion(registry);
        const cmp = compareSemver(current, latest);
        if (cmp >= 0) {
          const detail = cmp === 0 ? '已是最新版本' : `本地 ${current} 高于 registry ${latest}`;
          if (global.json) jsonResult({ ok: true, upgraded: false, current, latest, hasNewer: false, detail });
          else success(`${detail}(latest=${latest})`);
          return;
        }
        if (opts.check) {
          if (global.json) jsonResult({ ok: true, upgraded: false, current, latest, hasNewer: true, detail: '检测到新版本，使用 `loom upgrade` 升级' });
          else {
            warn(`发现新版本: ${current} → ${latest}`);
            info('运行 `loom upgrade` 进行升级');
          }
          return;
        }
        if (global.dryRun) {
          dryRunNotice(`npm install -g ${PACKAGE_NAME}@${latest} --registry=${registry}`);
          jsonResult({ ok: true, upgraded: false, dryRun: true, current, latest, hasNewer: true });
          return;
        }
        let ok = Boolean(global.yes);
        if (!ok) {
          if (global.json || isNonInteractive()) throw cliError('非交互模式下升级请加 --yes', ExitCode.UserError);
          ok = await askConfirm(`发现新版本 ${current} → ${latest}，是否升级?`, true);
        }
        if (!ok) {
          if (global.json) jsonResult({ ok: true, upgraded: false, current, latest, hasNewer: true, detail: '用户取消' });
          else info('已取消');
          return;
        }
        const args = ['install', '-g', `${PACKAGE_NAME}@${latest}`, `--registry=${registry}`];
        info(`执行: npm ${args.join(' ')}`);
        const result = await execa('npm', args, { reject: false, stdio: global.json ? 'pipe' : 'inherit' });
        if (result.exitCode !== 0) {
          const stderr = (result.stderr || '').toString();
          throw cliError(`npm install 失败 (exit ${result.exitCode})${stderr ? `: ${stderr.trim()}` : ''}`, ExitCode.SystemError);
        }
        if (global.json) jsonResult({ ok: true, upgraded: true, current, latest, registry });
        else success(`已升级到 ${latest}`);
      });
    });
}