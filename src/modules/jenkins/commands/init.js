import { cliError, ExitCode, info, success, jsonResult } from '../../../core/logger.js';
import { askText, askPassword, askConfirm } from '../../../core/prompt.js';
import { isNonInteractive, CONFIG_PATH } from '../../../core/config.js';
import { JenkinsClient } from '../client.js';
import { loadJenkinsConfig, saveJenkinsConfig, DEFAULT_URL } from '../config.js';

export async function initCommand(opts, globalOpts) {
  const cfg = loadJenkinsConfig();
  const canPrompt = !isNonInteractive() && !globalOpts.json && !globalOpts.yes;
  const hasFlags = Boolean(opts.user || opts.token);

  if (cfg.user && cfg.token && !opts.force && canPrompt && !hasFlags) {
    const ok = await askConfirm(`已保存 Jenkins 登录信息（${cfg.url} / ${cfg.user}）。要更新吗？`, true);
    if (!ok) {
      info('已取消，未做修改');
      return;
    }
  }

  let url = opts.url || cfg.url || DEFAULT_URL;
  let user = opts.user || '';
  let token = opts.token || '';

  if (canPrompt) {
    info('loom jk init - Jenkins 登录配置向导（回车采用 [方括号] 中的默认值）');
    if (opts.url) {
      url = opts.url;
    } else if (cfg.url) {
      // 地址已在 ~/.loomrc（modules.jenkins.url）或 LOOM_JENKINS_URL 中配置 → 不再询问
      info(`Jenkins 地址: ${cfg.url}（来自配置；如需更换请加 --url <地址>）`);
      url = cfg.url;
    } else {
      url = await askText('Jenkins 地址（例如 http://jenkins.example.com）', url, (v) => (String(v).trim() ? true : '不能为空'));
    }
    if (!opts.user) user = await askText('Jenkins 用户名', user || cfg.user || '', (v) => (String(v).trim() ? true : '不能为空'));
    if (!opts.token) {
      info('获取 API Token: 浏览器登录 Jenkins → 右上角用户名 → 设置(Configure) → API Token → 添加新 Token');
      const hint = cfg.token ? 'API Token（输入时不显示；留空沿用已保存的 Token）' : 'API Token（输入时不显示）';
      const input = await askPassword(hint);
      token = String(input).trim() || cfg.token || '';
    }
  } else if (!url || !user || !token) {
    throw cliError('非交互模式需要完整的登录信息：loom jk init -u <用户名> -t <API Token> [--url <地址>]', ExitCode.UserError);
  }

  user = String(user).trim();
  token = String(token).trim();
  url = String(url).trim().replace(/\/+$/, '');
  if (!url) throw cliError('Jenkins 地址不能为空', ExitCode.UserError);
  if (!user) throw cliError('用户名不能为空', ExitCode.UserError);
  if (!token) throw cliError('API Token 不能为空', ExitCode.UserError);

  // 用新凭据验证一次，通过后才写入配置
  const client = new JenkinsClient({ url, user, token });
  let me;
  try {
    me = await client.whoami();
  } catch (e) {
    throw cliError(`登录验证失败：${e.message}`, ExitCode.UserError);
  }
  if (!me || me.anonymous || !me.authenticated || me.name === 'anonymous') {
    throw cliError('认证失败：用户名或 API Token 不正确（请确认 Token 属于这个用户名，且账号能正常登录）', ExitCode.UserError);
  }

  saveJenkinsConfig({ url, user, token });
  success(`已登录 Jenkins: ${me.name}`);
  info(`服务器: ${url}`);
  info(`权限: ${(me.authorities || []).join(', ')}`);
  info(`凭据已保存到: ${CONFIG_PATH}（modules.jenkins，请勿分享该文件）`);
  jsonResult({
    ok: true,
    user: me.name,
    url,
    configPath: CONFIG_PATH,
    authorities: me.authorities || [],
  });
}