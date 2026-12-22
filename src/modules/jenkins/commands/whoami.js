import { requireAuth } from '../client.js';
import { cliError, ExitCode, out, quietResult, jsonResult } from '../../../core/logger.js';

export async function whoamiCommand(cfg, globalOpts) {
  const client = requireAuth(cfg);
  const me = await client.whoami();
  if (!me || me.anonymous || !me.authenticated || me.name === 'anonymous') {
    throw cliError('当前凭据未通过认证，请重新运行  loom jk init', ExitCode.UserError);
  }
  if (globalOpts.quiet) {
    quietResult(me.name);
    return;
  }
  out(`用户: ${me.name}`);
  out(`权限: ${(me.authorities || []).join(', ')}`);
  out(`服务器: ${cfg.url}`);
  jsonResult({ ok: true, user: me.name, url: cfg.url, authorities: me.authorities || [], authenticated: true });
}