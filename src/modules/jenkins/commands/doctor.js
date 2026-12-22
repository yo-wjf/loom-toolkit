import { CONFIG_PATH } from '../../../core/config.js';
import { ExitCode } from '../../../core/logger.js';
import { JenkinsClient } from '../client.js';

export async function doctorCommand(cfg, globalOpts) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

  add('node', true, `当前 Node ${process.version}`);
  add('config', Boolean(cfg.user && cfg.token), cfg.user && cfg.token ? CONFIG_PATH : '未配置 Jenkins 登录信息（先运行 loom jk init）');
  add('url', Boolean(cfg.url), cfg.url || '(空)');
  add('user', Boolean(cfg.user), cfg.user || '(空)');
  add('token', Boolean(cfg.token), cfg.token ? '已配置' : '(空)');

  if (cfg.url && cfg.user && cfg.token) {
    const client = new JenkinsClient(cfg);
    try {
      const me = await client.whoami();
      if (me && me.authenticated && !me.anonymous) {
        add('auth', true, `已登录: ${me.name}（${(me.authorities || []).join(', ')}）`);
      } else {
        add('auth', false, '凭据无效（whoAmI 返回 anonymous）');
      }
    } catch (e) {
      add('auth', false, e.message);
    }
  } else {
    add('auth', false, '缺少地址、用户名或 API Token');
  }

  const allOk = checks.every((c) => c.ok);
  if (globalOpts.json) {
    process.stdout.write(JSON.stringify({ ok: allOk, checks }, null, 2) + '\n');
  } else {
    for (const c of checks) {
      process.stdout.write(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}\n`);
    }
  }
  if (!allOk) process.exitCode = ExitCode.UserError;
  return allOk;
}