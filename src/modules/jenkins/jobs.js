import { cliError, ExitCode } from '../../core/logger.js';
import { askSelect } from '../../core/prompt.js';
import { isNonInteractive } from '../../core/config.js';

/** folder/job → /job/folder/job */
export function jobPathOf(name) {
  return name
    .split('/')
    .filter(Boolean)
    .map((seg) => '/job/' + encodeURIComponent(seg))
    .join('');
}

/** 把任务名 / URL / /job/a/job/b 形式统一成 folder/job 形式 */
export function normalizeJobInput(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      s = new URL(s).pathname;
    } catch {
      /* ignore */
    }
  }
  if (/(^|\/)job\//.test(s)) {
    const parts = s.split('/').filter(Boolean);
    const names = [];
    for (let i = 0; i < parts.length - 1; i++) {
      if (parts[i] === 'job') {
        names.push(decodeURIComponent(parts[i + 1]));
        i++;
      }
    }
    if (names.length) return names.join('/');
  }
  return s
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    })
    .join('/');
}

export function flattenJobs(nodes, prefix = '', out = []) {
  for (const n of nodes || []) {
    if (!n || !n.name) continue;
    const full = prefix ? `${prefix}/${n.name}` : n.name;
    const kids = Array.isArray(n.jobs) ? n.jobs : [];
    if (n.color || kids.length === 0) {
      out.push({ name: full, color: n.color || '', class: n._class || '', url: n.url || '' });
    }
    if (kids.length > 0) flattenJobs(kids, full, out);
  }
  return out;
}

/** 递归拉取全部任务（最多 4 层文件夹） */
export async function getAllJobs(client) {
  let node = 'name,color,_class,url';
  for (let i = 0; i < 4; i++) node = `name,color,_class,url,jobs[${node}]`;
  const data = await client.getJson(`/api/json?tree=${encodeURIComponent(`jobs[${node}]`)}`, '任务列表');
  return flattenJobs(data.jobs || []);
}

/**
 * 解析任务名：先按完整路径直接探测；否则在全部任务里做后缀/关键字模糊匹配。
 * 多个候选时：交互终端弹选择器；--json / --yes / 非交互模式直接报错列出候选。
 */
export async function resolveJob(client, rawInput, globalOpts) {
  const name = normalizeJobInput(rawInput);
  if (!name) throw cliError('请提供任务名（运行  loom jk jobs  可查看全部任务）', ExitCode.UserError);

  const probe = await client.request('GET', `${jobPathOf(name)}/api/json?tree=name`);
  if (probe.status >= 200 && probe.status < 300) return name;
  if (probe.status === 403) throw cliError(`没有访问任务 [${name}] 的权限 (HTTP 403)`, ExitCode.UserError);
  if (probe.status !== 404) throw cliError(`查询任务失败 (HTTP ${probe.status})：${name}`, ExitCode.SystemError);

  const all = await getAllJobs(client);
  const lower = name.toLowerCase();
  let cands = all.filter((j) => {
    const n = j.name.toLowerCase();
    return n === lower || n.endsWith('/' + lower);
  });
  if (cands.length === 0) cands = all.filter((j) => j.name.toLowerCase().includes(lower));
  if (cands.length === 1) return cands[0].name;
  if (cands.length === 0) throw cliError(`未找到任务 [${name}]。运行  loom jk jobs  可查看全部任务`, ExitCode.NotFound);

  const names = cands.map((c) => c.name);
  const listing = names.slice(0, 20).join('\n  ') + (names.length > 20 ? `\n  ...等共 ${names.length} 个` : '');
  if (globalOpts.json || globalOpts.yes || isNonInteractive()) {
    throw cliError(`任务名 [${name}] 匹配到多个任务，请写完整路径：\n  ${listing}`, ExitCode.UserError);
  }
  return await askSelect(`任务名 [${name}] 匹配到多个任务，请选择`, names);
}