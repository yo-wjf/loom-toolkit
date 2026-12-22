import prompts from 'prompts';
import chalk from 'chalk';
import { spawn } from 'node:child_process';
import { ExitCode, info, warn, success } from '../../core/logger.js';
import { requireAuth } from './client.js';
import { getAllJobs, jobPathOf } from './jobs.js';
import { statusOf, formatDuration, formatTime, resultLabel, snippet } from './format.js';
import { buildCommand } from './commands/build.js';
import { statusCommand } from './commands/status.js';
import { logCommand } from './commands/log.js';
import { paramsCommand } from './commands/params.js';
import { infoCommand } from './commands/info.js';
import { stopCommand } from './commands/stop.js';

/** 是否可以使用交互式选择器（TTY 且未禁用 / 未要求 json、quiet） */
export function canUseInteractive(globalOpts) {
  return Boolean(
    globalOpts &&
      globalOpts.interactive !== false &&
      !globalOpts.json &&
      !globalOpts.quiet &&
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      process.env.LOOM_NON_INTERACTIVE !== '1'
  );
}

/** 关键字过滤（子串、忽略大小写） */
export function filterJobs(jobs, keyword) {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return jobs;
  return jobs.filter((j) => j.name.toLowerCase().includes(kw));
}

function statusLabel(color) {
  const st = statusOf(color);
  return st.label + (st.building ? '·构建中' : '');
}

/** 按显示宽度补空格（中文按 2 算），让任务名对齐 */
function padLabel(label, width = 12) {
  let w = 0;
  for (const ch of label) w += ch.charCodeAt(0) > 255 ? 2 : 1;
  return label + ' '.repeat(Math.max(0, width - w));
}

export function toJobChoice(job) {
  const label = statusLabel(job.color);
  return {
    title: `${padLabel(label)}  ${job.name}`,
    value: job.name,
    search: `${job.name} ${label}`.toLowerCase(),
  };
}

export function suggestJobs(input, choices) {
  const q = String(input || '').trim().toLowerCase();
  if (!q) return choices;
  return choices.filter((c) => (c.search || String(c.title).toLowerCase()).includes(q));
}

/**
 * 运行一次 prompts 交互。
 * prompts 对 Esc（exit 事件）会 resolve 当前高亮值、对 Ctrl+C（abort）会抛错，
 * 这里统一用 onState 的 exited 标记 + try/catch 把它们都归一成 cancelled=true。
 */
async function runPrompt(options) {
  let state = null;
  try {
    const res = await prompts({
      ...options,
      onState: (s) => {
        state = s;
      },
    });
    if (state && state.exited) return { cancelled: true, value: undefined };
    if (!res || typeof res !== 'object' || res.value === undefined) return { cancelled: true, value: undefined };
    return { cancelled: false, value: res.value };
  } catch {
    return { cancelled: true, value: undefined };
  }
}

async function askAutocompleteJob(jobs, message) {
  const choices = jobs.map(toJobChoice);
  const r = await runPrompt({
    type: 'autocomplete',
    name: 'value',
    message,
    choices,
    limit: 12,
    suggest: suggestJobs,
    noMatches: '没有匹配（退格修改 / Esc 退出）',
    clearFirst: false,
  });
  if (r.cancelled) return null;
  return jobs.find((j) => j.name === r.value) || { name: String(r.value), color: '', url: '' };
}

async function askSelect(message, choices, initial = 0) {
  const r = await runPrompt({ type: 'select', name: 'value', message, choices, initial });
  return r.cancelled ? null : r.value;
}

async function askConfirm(message, initial = true) {
  const r = await runPrompt({ type: 'confirm', name: 'value', message, initial });
  return r.cancelled ? null : Boolean(r.value);
}

async function askText(message, initial = '') {
  const r = await runPrompt({ type: 'text', name: 'value', message, initial });
  return r.cancelled ? null : String(r.value);
}

async function askPassword(message) {
  const r = await runPrompt({ type: 'password', name: 'value', message });
  return r.cancelled ? null : String(r.value);
}
/** 不传任务名的命令（build/status/log/stop）用它弹选择器：拉取全部任务并选择 */
export async function pickJob(cfg, globalOpts, message = '选择任务') {
  const client = requireAuth(cfg);
  const all = await getAllJobs(client);
  if (all.length === 0) {
    info('还没有任务');
    return null;
  }
  return await askAutocompleteJob(all, `${message}(${all.length}个) ↑↓ 输入过滤 Enter 选择 Esc 退出`);
}

function shortType(t) {
  const s = String(t || '');
  const i = s.lastIndexOf('.');
  return i >= 0 ? s.slice(i + 1) : s;
}

/** 根据 parameterDefinitions 动态生成参数表单；返回 "k=v" 数组，取消返回 null */
async function promptBuildParams(defs) {
  info('');
  info('该任务需要构建参数（回车采用默认值，Esc 取消）：');
  const params = [];
  for (const d of defs) {
    const type = shortType(d.type);
    const name = String(d.name);
    const dv =
      d.defaultParameterValue && d.defaultParameterValue.value !== undefined ? String(d.defaultParameterValue.value) : '';
    const desc = d.description ? ' · ' + snippet(d.description, 60) : '';
    let value;
    if (/Choice/i.test(type) && Array.isArray(d.choices) && d.choices.length > 0) {
      const list = d.choices.map((c) => String(c));
      const defIdx = Math.max(0, list.indexOf(dv));
      value = await askSelect(
        `${name}（${type}）${desc}`,
        list.map((c) => ({ title: c, value: c })),
        defIdx
      );
    } else if (/Boolean/i.test(type)) {
      const defBool = /^true$/i.test(dv);
      const b = await askConfirm(`${name}（${type}）${desc} 默认: ${defBool ? '是' : '否'}`, defBool);
      value = b === null ? null : b ? 'true' : 'false';
    } else if (/Password/i.test(type)) {
      value = await askPassword(`${name}（${type}）${desc}`);
    } else {
      value = await askText(`${name}（${type}）${desc}`, dv);
    }
    if (value === null) return null;
    params.push(`${name}=${value}`);
  }
  return params;
}

/**
 * 交互式构建：没有通过 -p 指定参数时，若任务定义了参数则弹表单填写；
 * 填完展示参数摘要并确认，然后走与 `loom jk build` 完全一致的 buildCommand。
 */
export async function interactiveBuild(job, opts, cfg, globalOpts) {
  const client = requireAuth(cfg);
  let params = Array.isArray(opts.param) ? opts.param : [];
  if (params.length === 0) {
    const defs = await client.getJobParams(jobPathOf(job.name));
    if (defs.length > 0) {
      const filled = await promptBuildParams(defs);
      if (filled === null) {
        info('已取消');
        return;
      }
      params = filled;
      if (params.length > 0) {
        info('待提交参数:');
        for (const kv of params) info(`  ${kv}`);
        const ok = await askConfirm('确认触发构建?', true);
        if (!ok) {
          info('已取消');
          return;
        }
      }
    }
  }
  await buildCommand(job.name, { ...opts, param: params }, cfg, globalOpts);
}

function openInBrowser(url) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

const ACTION_CHOICES = [
  { title: '触发构建', value: 'build' },
  { title: '触发并等待结果', value: 'build-wait' },
  { title: '触发并实时追日志', value: 'build-follow' },
  { title: '查看最近状态', value: 'status' },
  { title: '查看最新日志', value: 'log' },
  { title: '跟踪最新日志', value: 'log-follow' },
  { title: '查看构建参数', value: 'params' },
  { title: '查看任务详情', value: 'info' },
  { title: '在浏览器打开', value: 'open' },
  { title: '停止正在进行的构建', value: 'stop' },
  { title: '← 返回任务列表', value: 'back' },
  { title: '退出', value: 'quit' },
];

async function pickAction(job, client) {
  let preview = '还没有构建记录';
  try {
    const b = await client.getBuild(jobPathOf(job.name), 'lastBuild');
    const state = b.building ? 'BUILDING (构建中)' : `${b.result} (${resultLabel(b.result)})`;
    preview = `#${b.number} ${state} ~${formatDuration(b.duration)} · ${formatTime(b.timestamp)}`;
  } catch (e) {
    if (e.exitCode !== ExitCode.NotFound) throw e;
  }
  process.stdout.write(`\n${chalk.bold(job.name)}\n  ${chalk.gray('最近构建: ')}${preview}\n`);
  return await askSelect(chalk.bold('选择操作'), ACTION_CHOICES, 0);
}

async function runJobAction(job, action, cfg, globalOpts) {
  switch (action) {
    case 'build':
      await interactiveBuild(job, { param: [], wait: false, follow: false, timeout: 1800 }, cfg, globalOpts);
      break;
    case 'build-wait':
      await interactiveBuild(job, { param: [], wait: true, follow: false, timeout: 1800 }, cfg, globalOpts);
      break;
    case 'build-follow':
      await interactiveBuild(job, { param: [], wait: true, follow: true, timeout: 1800 }, cfg, globalOpts);
      break;
    case 'status':
      await statusCommand(job.name, undefined, cfg, globalOpts);
      break;
    case 'log':
      await logCommand(job.name, undefined, { follow: false }, cfg, globalOpts);
      break;
    case 'log-follow':
      await logCommand(job.name, undefined, { follow: true }, cfg, globalOpts);
      break;
    case 'params':
      await paramsCommand(job.name, cfg, globalOpts);
      break;
    case 'info':
      await infoCommand(job.name, cfg, globalOpts);
      break;
    case 'stop':
      await stopCommand(job.name, undefined, cfg, globalOpts);
      break;
    case 'open':
      if (job.url) {
        openInBrowser(job.url);
        success(`已在浏览器打开: ${job.url}`);
      } else {
        warn('该任务没有 URL 信息');
      }
      break;
    default:
      break;
  }
}

/**
 * `loom jk jobs [keyword]` 的交互模式：
 * 选择任务（↑↓ 移动 / 输入过滤 / Enter 操作 / Esc 退出）→ 操作菜单 → 执行动作 → 回到列表刷新。
 */
export async function interactiveJobs(keyword, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const filter = keyword ? String(keyword).trim() : '';
  for (;;) {
    const all = await getAllJobs(client);
    const list = filterJobs(all, filter);
    if (list.length === 0) {
      info(filter ? `没有匹配 "${filter}" 的任务` : '还没有任务');
      return;
    }
    const msg = `选择任务(${filter ? `${filter}, ` : ''}${list.length}个) ↑↓ 输入过滤 Enter 操作 Esc 退出`;
    const job = await askAutocompleteJob(list, msg);
    if (!job) return; // Esc / Ctrl+C

    const action = await pickAction(job, client);
    if (!action || action === 'quit') return;
    if (action === 'back') continue;

    try {
      await runJobAction(job, action, cfg, globalOpts);
    } catch (e) {
      // 单次动作失败不退出交互会话
      process.stderr.write(chalk.red('错误: ') + (e && e.message ? e.message : String(e)) + '\n');
    }
    process.exitCode = 0; // 交互会话里某次构建失败不影响后续操作与最终退出码
  }
}