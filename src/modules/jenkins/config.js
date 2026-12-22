import { getModuleConfig, setModuleConfig, CONFIG_PATH } from '../../core/config.js';

/** 开源版不内置任何 Jenkins 地址，请在 loom jk init 或 ~/.loomrc 中配置 */
export const DEFAULT_URL = '';

/**
 * Jenkins 模块配置：~/.loomrc → modules.jenkins
 * 环境变量覆盖：LOOM_JENKINS_URL / LOOM_JENKINS_USER / LOOM_JENKINS_TOKEN
 */
export function loadJenkinsConfig() {
  const m = getModuleConfig('jenkins');
  const url = String(process.env.LOOM_JENKINS_URL || m.url || '').trim().replace(/\/+$/, '');
  const user = String(process.env.LOOM_JENKINS_USER || m.user || '').trim();
  const token = String(process.env.LOOM_JENKINS_TOKEN || m.token || '').trim();
  return { url, user, token, configPath: CONFIG_PATH };
}

export function saveJenkinsConfig({ url, user, token }) {
  const cur = getModuleConfig('jenkins');
  setModuleConfig('jenkins', {
    ...cur,
    url: String(url).trim().replace(/\/+$/, ''),
    user,
    token,
    updatedAt: new Date().toISOString(),
  });
}