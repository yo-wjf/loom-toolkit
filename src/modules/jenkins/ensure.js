import { cliError, ExitCode, info } from '../../core/logger.js';
import { isNonInteractive } from '../../core/config.js';
import { loadJenkinsConfig } from './config.js';
import { initCommand } from './commands/init.js';

function canPrompt(globalOpts) {
  return !globalOpts.json && !globalOpts.yes && !isNonInteractive();
}

/**
 * 其他 jk 命令（whoami / jobs / build / status / log / ...）的统一入口：
 * - 已配置 url + user + token → 直接返回配置，正常执行；
 * - 未配置且处于交互终端 → 自动进入登录向导（等价于 loom jk init），登录成功后继续执行原命令；
 * - 非交互（--json / 管道 / --yes）→ 直接报错，提示先运行 loom jk init。
 */
export async function ensureJenkinsConfig(globalOpts) {
  let cfg = loadJenkinsConfig();
  if (cfg.url && cfg.user && cfg.token) return cfg;
  if (!canPrompt(globalOpts)) {
    throw cliError('未配置 Jenkins 登录信息：请先运行  loom jk init  （或 loom jk -i）', ExitCode.UserError);
  }
  info('尚未登录 Jenkins，自动进入登录向导（loom jk init）...');
  await initCommand({}, globalOpts);
  cfg = loadJenkinsConfig();
  if (!cfg.url || !cfg.user || !cfg.token) {
    throw cliError('登录向导未完成：缺少 Jenkins 地址 / 用户名 / API Token', ExitCode.UserError);
  }
  return cfg;
}

/**
 * 执行需要认证的 jk 命令：
 * - 未登录时先自动走一遍登录向导（见 ensureJenkinsConfig）；
 * - 若执行中报「认证失败或登录已过期」，在交互终端里自动重新登录并重试一次。
 */
export async function withJenkinsAuth(globalOpts, fn) {
  let cfg = await ensureJenkinsConfig(globalOpts);
  try {
    return await fn(cfg);
  } catch (err) {
    const msg = err && err.message ? err.message : '';
    if (msg.includes('认证失败或登录已过期') && canPrompt(globalOpts)) {
      info('Jenkins 凭据已失效，自动重新进入登录向导...');
      await initCommand({ force: true }, globalOpts);
      cfg = loadJenkinsConfig();
      return await fn(cfg);
    }
    throw err;
  }
}