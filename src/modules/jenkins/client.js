import { cliError, ExitCode, debug } from '../../core/logger.js';
import { snippet } from './format.js';

const AUTH_HINT = '认证失败或登录已过期：请重新运行  loom jk init  更新用户名 / API Token';

function authError() {
  return cliError(AUTH_HINT, ExitCode.UserError);
}

function parseQueueId(location) {
  const m = String(location || '').match(/\/queue\/item\/(\d+)/);
  return m ? Number(m[1]) : null;
}

export class JenkinsClient {
  constructor({ url, user, token }) {
    this.baseUrl = String(url).replace(/\/+$/, '');
    this.auth = 'Basic ' + Buffer.from(user + ':' + token, 'utf8').toString('base64');
    this.cookies = new Map();
    this._crumb = undefined; // undefined=未获取, null=服务端未开启 CSRF
  }

  _rememberCookies(res) {
    let list = [];
    if (typeof res.headers.getSetCookie === 'function') list = res.headers.getSetCookie();
    else {
      const raw = res.headers.get('set-cookie');
      if (raw) list = [raw];
    }
    for (const c of list) {
      const semi = c.indexOf(';');
      const pair = semi >= 0 ? c.slice(0, semi) : c;
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async _fetch(method, path, opts = {}) {
    const url = /^https?:\/\//i.test(path) ? path : this.baseUrl + (path.startsWith('/') ? path : '/' + path);
    const headers = { Authorization: this.auth, ...(opts.headers || {}) };
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.Cookie = cookie;
    if (opts.body !== undefined && opts.contentType) headers['Content-Type'] = opts.contentType;
    debug(`${method} ${url}${opts.body ? '  body=' + opts.body : ''}`);
    let res;
    try {
      res = await fetch(url, { method, headers, body: opts.body, redirect: 'manual' });
    } catch (e) {
      const reason = e?.cause?.code || e?.cause?.message || e?.message || String(e);
      throw cliError(`无法连接 Jenkins（${this.baseUrl}）：${reason}`, ExitCode.SystemError);
    }
    this._rememberCookies(res);
    const text = await res.text();
    const location = res.headers.get('location') || '';
    const isRedirect = res.status >= 300 && res.status < 400;
    if (res.status === 401 || (isRedirect && /\/login(\?|$)/.test(location))) throw authError();
    if (res.status === 403 && /j_spring_security_check|Authentication required/.test(text)) throw authError();
    return { status: res.status, headers: res.headers, text, location };
  }

  async _ensureCrumb() {
    if (this._crumb !== undefined) return this._crumb;
    const res = await this._fetch('GET', '/crumbIssuer/api/json');
    if (res.status === 404) {
      this._crumb = null;
      return null;
    }
    if (res.status >= 200 && res.status < 300) {
      let j;
      try {
        j = JSON.parse(res.text);
      } catch {
        throw cliError('crumbIssuer 返回内容无法解析', ExitCode.SystemError);
      }
      this._crumb = { field: j.crumbRequestField || 'Jenkins-Crumb', value: String(j.crumb ?? '') };
      return this._crumb;
    }
    throw cliError(`获取 CSRF 校验信息失败 (HTTP ${res.status})`, ExitCode.SystemError);
  }

  /** 带认证 + CSRF crumb + Cookie 会话的底层请求 */
  async request(method, path, opts = {}) {
    if (method === 'GET' || method === 'HEAD') return this._fetch(method, path, opts);
    const crumb = await this._ensureCrumb();
    const headers = { ...(opts.headers || {}) };
    if (crumb && crumb.value) headers[crumb.field] = crumb.value;
    return this._fetch(method, path, { ...opts, headers });
  }

  async getJson(path, what = '') {
    const res = await this.request('GET', path);
    if (res.status === 404) throw cliError(`未找到${what ? ' ' + what : ''} (HTTP 404)`, ExitCode.NotFound);
    if (res.status === 403) throw cliError(`没有权限访问${what ? ' ' + what : ''} (HTTP 403)`, ExitCode.UserError);
    if (res.status < 200 || res.status >= 300) {
      throw cliError(`请求失败 (HTTP ${res.status})${what ? '：' + what : ''} ${snippet(res.text)}`, ExitCode.SystemError);
    }
    try {
      return JSON.parse(res.text);
    } catch {
      throw cliError(`返回内容不是合法 JSON${what ? '：' + what : ''}`, ExitCode.SystemError);
    }
  }

  whoami() {
    return this.getJson('/whoAmI/api/json', 'whoAmI');
  }

  /** 触发构建。params: 字符串数组 ["k=v", ...] */
  async triggerBuild(jobPath, params) {
    let res;
    let usedDefaults = false;
    if (params && params.length > 0) {
      const body = params
        .map((kv) => {
          const i = kv.indexOf('=');
          return encodeURIComponent(kv.slice(0, i)) + '=' + encodeURIComponent(kv.slice(i + 1));
        })
        .join('&');
      res = await this.request('POST', `${jobPath}/buildWithParameters`, {
        body,
        contentType: 'application/x-www-form-urlencoded',
      });
    } else {
      res = await this.request('POST', `${jobPath}/build`);
      if (res.status === 400) {
        // 带参数的任务直接 /build 会 400 → 用默认参数再试
        const retry = await this.request('POST', `${jobPath}/buildWithParameters`);
        if (retry.status >= 200 && retry.status < 300) {
          res = retry;
          usedDefaults = true;
        }
      }
    }
    if (res.status === 400) {
      throw cliError(
        `触发失败 (HTTP 400)：该任务可能需要参数。先运行  loom jk params <任务>  查看参数，再用 -p key=value 传入。 ${snippet(res.text, 300)}`,
        ExitCode.UserError
      );
    }
    if (res.status === 409) throw cliError('触发失败 (HTTP 409)：任务可能被禁用，或上一次同名构建还没结束', ExitCode.UserError);
    if (res.status === 404) throw cliError('触发失败：任务不存在 (HTTP 404)', ExitCode.NotFound);
    if (res.status === 403) throw cliError('没有权限触发该任务 (HTTP 403)', ExitCode.UserError);
    if (![200, 201, 302, 303].includes(res.status)) {
      throw cliError(`触发失败 (HTTP ${res.status})：${snippet(res.text)}`, ExitCode.SystemError);
    }
    const queueUrl = res.location || '';
    return { queueId: parseQueueId(queueUrl), queueUrl, usedDefaults, status: res.status };
  }

  getQueueItem(queueId) {
    return this.getJson(`/queue/item/${queueId}/api/json?tree=id,why,cancelled,executable[number,url]`, `队列 #${queueId}`);
  }

  getQueue() {
    const tree = 'items[id,why,blocked,buildableIn,stuck,inQueueSince,task[name,url],params]';
    return this.getJson(`/queue/api/json?tree=${encodeURIComponent(tree)}`, '构建队列');
  }

  getBuild(jobPath, numOrLast) {
    const tree = 'number,result,building,duration,timestamp,url,displayName';
    return this.getJson(`${jobPath}/${numOrLast}/api/json?tree=${tree}`, `${jobPath} #${numOrLast}`);
  }

  getJobParams(jobPath) {
    const tree = 'property[parameterDefinitions[name,type,description,defaultParameterValue[value],choices]]';
    return this.getJson(`${jobPath}/api/json?tree=${encodeURIComponent(tree)}`, jobPath).then((j) => {
      const defs = [];
      for (const prop of j.property || []) {
        if (prop && Array.isArray(prop.parameterDefinitions)) defs.push(...prop.parameterDefinitions);
      }
      return defs;
    });
  }

  async getConsoleText(jobPath, number) {
    const res = await this.request('GET', `${jobPath}/${number}/consoleText`);
    if (res.status === 404) throw cliError(`找不到 #${number} 的控制台日志 (HTTP 404)`, ExitCode.NotFound);
    if (res.status === 403) throw cliError('没有权限查看控制台日志 (HTTP 403)', ExitCode.UserError);
    if (res.status < 200 || res.status >= 300) throw cliError(`读取日志失败 (HTTP ${res.status})`, ExitCode.SystemError);
    return res.text;
  }

  async getProgressiveText(jobPath, number, start) {
    const res = await this.request('GET', `${jobPath}/${number}/logText/progressiveText?start=${start}`);
    if (res.status === 404) throw cliError(`找不到 #${number} 的控制台日志 (HTTP 404)`, ExitCode.NotFound);
    if (res.status === 403) throw cliError('没有权限查看控制台日志 (HTTP 403)', ExitCode.UserError);
    if (res.status < 200 || res.status >= 300) throw cliError(`读取日志失败 (HTTP ${res.status})`, ExitCode.SystemError);
    const sizeHdr = res.headers.get('x-text-size');
    const moreHdr = res.headers.get('x-more-data');
    return {
      text: res.text,
      size: sizeHdr && /^\d+$/.test(sizeHdr) ? Number(sizeHdr) : null,
      more: String(moreHdr || '').toLowerCase() === 'true',
    };
  }

  async stopBuild(jobPath, number) {
    const res = await this.request('POST', `${jobPath}/${number}/stop`);
    if (res.status === 404) throw cliError(`构建 #${number} 不存在 (HTTP 404)`, ExitCode.NotFound);
    if (res.status === 403) throw cliError('没有权限停止该构建 (HTTP 403)', ExitCode.UserError);
    if (res.status >= 400) throw cliError(`停止构建失败 (HTTP ${res.status})：${snippet(res.text)}`, ExitCode.SystemError);
    return res;
  }
}

export function requireAuth(cfg) {
  if (!cfg.user || !cfg.token) {
    throw cliError('未配置 Jenkins 登录信息：请先运行  loom jk init  （或 loom jk init -u 用户名 -t API_Token）', ExitCode.UserError);
  }
  return new JenkinsClient(cfg);
}