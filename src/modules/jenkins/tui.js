// loom jenkins 全屏 TUI（loom jk ui）：左右分栏 + 预览窗 + 任务/队列标签页 + 多选批量触发 + 收藏/最近使用 + 定时刷新
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import chalk from 'chalk';
import { cliError, ExitCode } from '../../core/logger.js';
import { getModuleConfig, setModuleConfig } from '../../core/config.js';
import { requireAuth } from './client.js';
import { getAllJobs, jobPathOf } from './jobs.js';
import { statusOf, formatDuration, formatTime, resultLabel } from './format.js';
import { interactiveBuild } from './interactive.js';
import { statusCommand } from './commands/status.js';
import { logCommand } from './commands/log.js';
import { paramsCommand } from './commands/params.js';
import { infoCommand } from './commands/info.js';

// ---------- 显示宽度辅助（中文按 2 列） ----------

function cpWidth(cp) {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  ) {
    return 2;
  }
  return 1;
}

const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(s) {
  return String(s).replace(ANSI_RE, '');
}

export function dispWidth(s) {
  let w = 0;
  for (const ch of stripAnsi(s)) w += cpWidth(ch.codePointAt(0));
  return w;
}

/** 按显示宽度截断（保留 ANSI 颜色序列，超宽加 …） */
export function truncDisp(str, maxWidth, ellipsis = '…') {
  const s = String(str);
  if (maxWidth <= 0) return '';
  if (dispWidth(s) <= maxWidth) return s;
  const ew = dispWidth(ellipsis);
  let out = '';
  let w = 0;
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\x1b') {
      const m = s.slice(i).match(/^\x1b\[[0-9;]*m/);
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const cw = cpWidth(cp);
    if (w + cw > maxWidth - ew) break;
    out += ch;
    w += cw;
    i += ch.length;
  }
  return out + '\x1b[0m' + ellipsis;
}

export function padEndDisp(s, width) {
  const t = truncDisp(String(s), width);
  const w = dispWidth(t);
  return w >= width ? t : t + ' '.repeat(width - w);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function statusLabelOf(color) {
  const st = statusOf(color);
  return st.label + (st.building ? '·构建中' : '');
}

function padLabel(label, width = 12) {
  let w = 0;
  for (const ch of label) w += cpWidth(ch.codePointAt(0));
  return label + ' '.repeat(Math.max(0, width - w));
}

// ---------- 排序：收藏置顶 → 最近使用 → 其它 ----------

export function orderJobsByFavoriteAndRecent(jobs, favorites, recent) {
  const fav = new Set(favorites || []);
  const rec = new Map((recent || []).map((n, i) => [n, i]));
  const f = [];
  const r = [];
  const o = [];
  for (const j of jobs) {
    if (fav.has(j.name)) f.push(j);
    else if (rec.has(j.name)) r.push(j);
    else o.push(j);
  }
  r.sort((a, b) => rec.get(a.name) - rec.get(b.name));
  return [...f, ...r, ...o];
}

/** 读取/保存 UI 状态（收藏、最近使用）到 ~/.loomrc 的 modules.jenkins.ui */
function loadUiState() {
  try {
    const m = getModuleConfig('jenkins');
    const ui = m && m.ui && typeof m.ui === 'object' ? m.ui : {};
    return {
      favorites: Array.isArray(ui.favorites) ? ui.favorites.map(String) : [],
      recent: Array.isArray(ui.recent) ? ui.recent.map(String) : [],
    };
  } catch {
    return { favorites: [], recent: [] };
  }
}

function saveUiState(favorites, recent) {
  try {
    const m = getModuleConfig('jenkins');
    setModuleConfig('jenkins', {
      ...m,
      ui: { favorites: favorites.slice(0, 100), recent: recent.slice(0, 30) },
    });
  } catch {
    /* 保存失败不影响使用 */
  }
}

function openInBrowser(url) {
  if (!url) return false;
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return true;
}

const JOB_ACTIONS = [
  { label: '触发构建', value: 'build' },
  { label: '触发并等待结果', value: 'build-wait' },
  { label: '触发并实时追日志', value: 'build-follow' },
  { label: '查看最近状态', value: 'status' },
  { label: '查看最新日志', value: 'log' },
  { label: '跟踪最新日志', value: 'log-follow' },
  { label: '查看构建参数', value: 'params' },
  { label: '查看任务详情', value: 'info' },
  { label: '在浏览器打开', value: 'open' },
  { label: '停止正在进行的构建', value: 'stop' },
  { label: '关闭', value: 'close' },
];

// ---------- 主函数 ----------

export async function runJenkinsTui(keyword, cfg, globalOpts, options = {}) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw cliError('loom jk ui 需要交互式终端（TTY）；脚本里请使用 loom jk jobs / build 等命令', ExitCode.UserError);
  }
  const client = requireAuth(cfg);
  const refreshSec = Number(options.refreshInterval) > 0 ? Number(options.refreshInterval) : 15;
  const refreshMs = refreshSec * 1000;
  const PREVIEW_TTL_MS = Math.min(refreshMs, 10000);
  const uiState = loadUiState();

  const state = {
    user: cfg.user || '',
    tab: 'jobs',
    filter: keyword ? String(keyword).trim() : '',
    filterEditing: false,
    filterBeforeEdit: '',
    cursor: 0,
    scroll: 0,
    selected: new Set(),
    jobs: [],
    queueItems: [],
    queueCursor: 0,
    favorites: uiState.favorites,
    recent: uiState.recent,
    menu: null,
    confirm: null,
    message: '',
    messageTone: 'info',
    preview: null,
    previewName: '',
    previewLoading: false,
    previewError: null,
    refreshing: false,
    lastRefresh: 0,
    busy: false,
    suspended: false,
    quit: false,
  };

  const previewCache = new Map(); // name -> { at, data }
  let previewTimer = null;
  let previewSeq = 0;
  let renderScheduled = false;
  let tickTimer = null;
  let autoTimer = null;

  const out = (s) => process.stdout.write(s);

  // ---------- 数据视图 ----------

  function viewJobs() {
    const filtered = filterJobsLocal(state.jobs, state.filter);
    return orderJobsByFavoriteAndRecent(filtered, state.favorites, state.recent);
  }

  function filterJobsLocal(jobs, kw) {
    const q = String(kw || '').trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) => j.name.toLowerCase().includes(q));
  }

  function currentJob() {
    const view = viewJobs();
    if (view.length === 0) return null;
    if (state.cursor >= view.length) state.cursor = view.length - 1;
    if (state.cursor < 0) state.cursor = 0;
    return view[state.cursor];
  }

  function setMessage(msg, tone = 'info') {
    state.message = msg;
    state.messageTone = tone;
    requestRender();
  }

  function addRecent(name) {
    state.recent = [name, ...state.recent.filter((n) => n !== name)].slice(0, 30);
    saveUiState(state.favorites, state.recent);
  }

  function toggleFavorite(name) {
    if (state.favorites.includes(name)) state.favorites = state.favorites.filter((n) => n !== name);
    else state.favorites = [...state.favorites, name];
    saveUiState(state.favorites, state.recent);
  }

  // ---------- 预览数据 ----------

  async function fetchJobDetail(job) {
    const jp = jobPathOf(job.name);
    const fields = 'builds[number,result,timestamp,duration,building,url]';
    const tree = `color,description,buildable,inQueue,nextBuildNumber,property[parameterDefinitions[name,type]],${fields}{0,8}`;
    let detail;
    try {
      detail = await client.getJson(`${jp}/api/json?tree=${encodeURIComponent(tree)}`, job.name);
    } catch (e) {
      if (e && e.exitCode === ExitCode.NotFound) throw e;
      // 兼容不支持 tree 范围语法的旧版 Jenkins
      const treeNoRange = `color,description,buildable,inQueue,nextBuildNumber,property[parameterDefinitions[name,type]],${fields}`;
      detail = await client.getJson(`${jp}/api/json?tree=${encodeURIComponent(treeNoRange)}`, job.name);
    }
    const paramNames = [];
    for (const prop of detail.property || []) {
      if (prop && Array.isArray(prop.parameterDefinitions)) {
        for (const d of prop.parameterDefinitions) paramNames.push(String(d.name));
      }
    }
    return {
      color: detail.color || job.color,
      description: detail.description || '',
      buildable: detail.buildable,
      inQueue: detail.inQueue,
      nextBuildNumber: detail.nextBuildNumber,
      paramNames,
      builds: Array.isArray(detail.builds) ? detail.builds : [],
    };
  }

  function schedulePreview(delayMs = 100) {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = null;
      void loadPreview();
    }, delayMs);
  }

  async function loadPreview() {
    if (state.tab !== 'jobs') return;
    const job = currentJob();
    if (!job) {
      state.preview = null;
      state.previewName = '';
      requestRender();
      return;
    }
    const cached = previewCache.get(job.name);
    if (state.previewName !== job.name) {
      state.previewName = job.name;
      state.preview = cached ? cached.data : null;
      state.previewError = null;
      requestRender();
    }
    if (cached && Date.now() - cached.at < PREVIEW_TTL_MS) return;
    const seq = ++previewSeq;
    state.previewLoading = true;
    requestRender();
    try {
      const data = await fetchJobDetail(job);
      previewCache.set(job.name, { at: Date.now(), data });
      if (seq === previewSeq && state.previewName === job.name) {
        state.preview = data;
        state.previewError = null;
      }
    } catch (e) {
      if (seq === previewSeq && state.previewName === job.name) {
        state.previewError = e && e.message ? e.message : String(e);
        if (!cached) state.preview = null;
      }
    } finally {
      if (seq === previewSeq) {
        state.previewLoading = false;
        requestRender();
      }
    }
  }

  // ---------- 刷新 ----------

  async function refreshAll({ quiet = false } = {}) {
    if (state.refreshing) return;
    state.refreshing = true;
    try {
      const [jobs, q] = await Promise.all([getAllJobs(client), client.getQueue().catch(() => ({ items: [] }))]);
      state.jobs = jobs;
      state.queueItems = (q.items || []).map((it) => ({
        id: it.id,
        job: (it.task && it.task.name) || '',
        why: String(it.why || '').replace(/\s+/g, ' ').trim(),
        inQueueSince: it.inQueueSince || 0,
        blocked: Boolean(it.blocked),
      }));
      state.lastRefresh = Date.now();
      if (state.queueCursor >= state.queueItems.length) state.queueCursor = Math.max(0, state.queueItems.length - 1);
      if (state.tab === 'jobs') schedulePreview(10);
      if (!quiet) setMessage(`已刷新：${jobs.length} 个任务 · 队列 ${state.queueItems.length} 项`, 'ok');
      else requestRender();
    } catch (e) {
      setMessage('刷新失败: ' + (e && e.message ? e.message : String(e)), 'err');
    } finally {
      state.refreshing = false;
    }
  }

  // ---------- 渲染调度 ----------

  function requestRender() {
    if (renderScheduled || state.suspended || state.quit) return;
    renderScheduled = true;
    setImmediate(() => {
      renderScheduled = false;
      render();
    });
  }

  // ---------- 渲染 ----------

  function buildModalBox(title, lines, maxWidth) {
    const bw = Math.max(30, Math.min(maxWidth, 72));
    const inner = bw - 2;
    const res = [];
    res.push('╭─ ' + truncDisp(title, inner - 4) + ' ' + '─'.repeat(Math.max(0, inner - dispWidth(title) - 3)) + '╮');
    for (const l of lines) res.push('│' + padEndDisp(' ' + String(l), inner) + '│');
    res.push('╰' + '─'.repeat(inner) + '╯');
    return res;
  }

  function overlayBox(mainRows, box, W) {
    const boxW = Math.max(...box.map((l) => dispWidth(l)));
    const left = Math.max(0, Math.floor((W - boxW) / 2));
    const top = Math.max(0, Math.floor((mainRows.length - box.length) / 2));
    for (let i = 0; i < box.length; i++) {
      const row = top + i;
      if (row < 0 || row >= mainRows.length) continue;
      mainRows[row] = ' '.repeat(left) + padEndDisp(box[i], boxW) + ' '.repeat(Math.max(0, W - left - boxW));
    }
  }

  function buildPreviewLines(job, width) {
    if (!job) return [chalk.gray(' （无匹配任务）')];
    const lines = [];
    const fav = state.favorites.includes(job.name);
    lines.push(chalk.bold(job.name) + (fav ? chalk.yellow('  ★') : ''));
    lines.push(chalk.gray('─'.repeat(Math.max(4, width))));
    if (state.previewError) lines.push(chalk.red(' 预览加载失败: ' + truncDisp(state.previewError, width - 16)));
    const p = state.preview && state.previewName === job.name ? state.preview : null;
    if (!p) {
      lines.push(chalk.gray(state.previewLoading ? ' 加载中…' : ' （暂无预览）'));
      return lines;
    }
    const builds = Array.isArray(p.builds) ? p.builds : [];
    const last = builds[0];
    lines.push(` 状态: ${statusLabelOf(p.color || job.color)}`);
    if (p.description) lines.push(` 描述: ${truncDisp(String(p.description).replace(/\s+/g, ' ').trim(), width - 7)}`);
    if (last) {
      const bs = last.building ? 'BUILDING (构建中)' : `${last.result} (${resultLabel(last.result)})`;
      lines.push(` 最近构建: #${last.number} ${bs}`);
      lines.push(`   耗时 ${formatDuration(last.duration)} · ${formatTime(last.timestamp)}`);
    } else {
      lines.push(' 最近构建: 无');
    }
    lines.push(` 参数: ${p.paramNames && p.paramNames.length ? p.paramNames.join(', ') : '无'}`);
    const recIdx = state.recent.indexOf(job.name);
    if (recIdx >= 0) lines.push(chalk.gray(` 最近使用: 最近第 ${recIdx + 1} 个`));
    lines.push('');
    lines.push(chalk.bold(' 最近构建历史:'));
    if (builds.length === 0) lines.push(chalk.gray('  （暂无构建记录）'));
    else {
      for (const b of builds.slice(0, 8)) {
        const r = b.building ? 'BUILDING' : b.result || '?';
        lines.push(`  #${String(b.number).padEnd(4)} ${r.padEnd(9)} ${formatDuration(b.duration).padEnd(8)} ${formatTime(b.timestamp).slice(5, 16)}`);
      }
    }
    return lines.map((l) => truncDisp(l, width));
  }

  function render() {
    if (state.suspended || state.quit) return;
    const W = Math.max(60, process.stdout.columns || 100);
    const H = Math.max(16, process.stdout.rows || 30);
    const lines = new Array(H).fill('');
    const sep = '─'.repeat(W);
    const now = new Date();
    const clock = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    const view = viewJobs();
    if (state.cursor >= view.length) state.cursor = Math.max(0, view.length - 1);
    if (state.cursor < 0) state.cursor = 0;

    // 第 1 行：标题 + 标签页 + 右侧状态
    const qn = state.queueItems.length;
    const tabJobs = state.tab === 'jobs' ? chalk.bgCyan.black.bold(' 任务 ') : chalk.gray(' 任务 ');
    const tabQueue = state.tab === 'queue' ? chalk.bgCyan.black.bold(` 队列(${qn}) `) : chalk.gray(` 队列(${qn}) `);
    const headLeft = ` loom · jenkins   ${tabJobs} ${tabQueue}`;
    const ago = state.lastRefresh ? `${Math.max(0, Math.round((Date.now() - state.lastRefresh) / 1000))}s 前刷新` : '加载中';
    const headRight = `${state.user} · ${clock} · 每 ${refreshSec}s 自动刷新 · ${ago} `;
    const lw = dispWidth(headLeft);
    const rw = dispWidth(headRight);
    lines[0] = lw + rw + 1 <= W ? headLeft + ' '.repeat(W - lw - rw) + headRight : truncDisp(headLeft, W);
    lines[1] = chalk.gray(sep);

    // 第 3 行：过滤 / 队列信息
    if (state.tab === 'jobs') {
      if (state.filterEditing) {
        lines[2] = ` / 过滤: ${state.filter}█  （Enter 确定 · Esc 取消 · Backspace 删除）`;
      } else {
        const pos = view.length ? `${state.cursor + 1}/${view.length}` : '0/0';
        lines[2] = ` 过滤: ${state.filter || chalk.gray('(无)')}   共 ${view.length} 个 · 第 ${pos} · 已选 ${state.selected.size} · 收藏 ${state.favorites.length}`;
      }
    } else {
      lines[2] = ` 构建队列：共 ${qn} 项（每 ${refreshSec}s 自动刷新）`;
    }
    lines[2] = truncDisp(lines[2], W);
    lines[3] = chalk.gray(sep);

    // 主区域
    const mainTop = 4;
    const mainH = Math.max(3, H - 7);
    const mainRows = new Array(mainH).fill('');

    if (state.tab === 'jobs') {
      const LW = Math.max(30, Math.min(Math.floor((W - 1) * 0.46), W - 24));
      const RW = Math.max(10, W - LW - 1);

      if (state.cursor < state.scroll) state.scroll = state.cursor;
      if (state.cursor >= state.scroll + mainH) state.scroll = state.cursor - mainH + 1;
      if (state.scroll > Math.max(0, view.length - mainH)) state.scroll = Math.max(0, view.length - mainH);
      if (state.scroll < 0) state.scroll = 0;

      for (let r = 0; r < mainH; r++) {
        const i = state.scroll + r;
        const j = view[i];
        if (!j) {
          mainRows[r] = '';
          continue;
        }
        const isCur = i === state.cursor;
        const sel = state.selected.has(j.name);
        const fav = state.favorites.includes(j.name);
        const label = padLabel(statusLabelOf(j.color), 12);
        let rowText = `${isCur ? '>' : ' '} [${sel ? 'x' : ' '}] ${fav ? '★' : ' '} ${label} ${j.name}`;
        rowText = padEndDisp(rowText, LW);
        if (isCur) rowText = chalk.inverse(rowText);
        mainRows[r] = rowText;
      }

      const pLines = buildPreviewLines(currentJob(), RW);
      for (let r = 0; r < mainH; r++) {
        mainRows[r] = padEndDisp(mainRows[r] || '', LW) + '│' + padEndDisp(pLines[r] || '', RW);
      }
    } else {
      const q = state.queueItems;
      if (q.length === 0) {
        mainRows[0] = chalk.gray('  构建队列为空');
      } else {
        if (state.queueCursor < 0) state.queueCursor = 0;
        if (state.queueCursor >= q.length) state.queueCursor = q.length - 1;
        mainRows[0] = chalk.bold('  ' + padEndDisp('#', 8) + padEndDisp('任务', 44) + padEndDisp('等待原因', 40) + '已等待');
        for (let r = 1; r < mainH; r++) {
          const i = r - 1;
          if (i >= q.length) break;
          const it = q[i];
          const waited = it.inQueueSince ? formatDuration(Math.max(0, Date.now() - it.inQueueSince)) : '-';
          let rowText = `  ${padEndDisp('#' + it.id, 8)}${padEndDisp(it.job, 44)}${padEndDisp(it.why || '-', 40)}${waited}`;
          rowText = padEndDisp(rowText, W);
          mainRows[r] = i === state.queueCursor ? chalk.inverse(rowText) : rowText;
        }
      }
    }

    // 覆盖层：确认框 / 操作菜单
    if (state.confirm) {
      const box = buildModalBox('确认', [...String(state.confirm.message || '').split('\n'), '', '[y] 确认    [n] / Esc 取消'], W - 4);
      overlayBox(mainRows, box, W);
    } else if (state.menu) {
      const items = state.menu.items.map((it, i) => `${i === state.menu.index ? '>' : ' '} ${i + 1}. ${it.label}`);
      const box = buildModalBox(state.menu.title, items, W - 4);
      overlayBox(mainRows, box, W);
    }

    for (let r = 0; r < mainH; r++) lines[mainTop + r] = mainRows[r];

    // 底部：消息行 + 快捷键
    lines[H - 3] = chalk.gray(sep);
    const msg = state.message || '';
    lines[H - 2] = state.messageTone === 'ok' ? chalk.green(' ' + truncDisp(msg, W - 2)) : state.messageTone === 'err' ? chalk.red(' ' + truncDisp(msg, W - 2)) : chalk.gray(' ' + truncDisp(msg, W - 2));

    let footer;
    if (state.confirm) footer = ' y 确认 · n / Esc 取消';
    else if (state.menu) footer = ' ↑↓ 选择 · Enter 执行 · Esc 关闭';
    else if (state.filterEditing) footer = ' 直接输入过滤 · Backspace 删除 · Enter 确定 · Esc 取消';
    else if (state.tab === 'jobs') footer = ' ↑↓/jk 移动 · Enter 操作 · Space 多选 · b 批量触发 · s 收藏 · / 过滤 · Tab 队列 · r 刷新 · q 退出';
    else footer = ' ↑↓ 移动 · Enter 在任务页查看 · Tab 任务 · r 刷新 · q 退出';
    lines[H - 1] = chalk.inverse(padEndDisp(footer, W));

    let frame = '';
    for (let i = 0; i < H; i++) frame += `\x1b[${i + 1};1H` + lines[i] + '\x1b[K';
    out(frame);
  }

  // ---------- 交互动作 ----------

  function moveCursor(delta) {
    const view = viewJobs();
    if (view.length === 0) return;
    state.cursor = (state.cursor + delta + view.length) % view.length;
    schedulePreview();
    requestRender();
  }

  async function suspendRun(fn, { pauseAfter = true } = {}) {
    if (state.suspended) return;
    state.suspended = true;
    showCursorLeaveAlt();
    try {
      await fn();
    } catch (e) {
      out(chalk.red('\n错误: ' + (e && e.message ? e.message : String(e)) + '\n'));
    }
    if (pauseAfter) {
      await waitForEnter('\n按 Enter 返回 loom jk ui ... ');
    } else {
      await new Promise((r) => setTimeout(r, 300));
    }
    state.suspended = false;
    enterAltHideCursor();
    try {
      process.stdin.setRawMode(true);
      process.stdin.resume();
    } catch {
      /* ignore */
    }
    state.preview = null;
    state.previewName = '';
    previewCache.clear();
    await refreshAll({ quiet: true });
    requestRender();
  }

  function waitForEnter(promptText) {
    return new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(promptText, () => {
        rl.close();
        resolve();
      });
    });
  }

  async function doTriggerOne(job) {
    try {
      const r = await client.triggerBuild(jobPathOf(job.name), []);
      addRecent(job.name);
      const q = r.queueId ? `（队列号 #${r.queueId}）` : '';
      setMessage(`已触发 ${job.name}${q}${r.usedDefaults ? ' · 使用默认参数' : ''}`, 'ok');
      previewCache.delete(job.name);
      await refreshAll({ quiet: true });
    } catch (e) {
      setMessage('触发失败: ' + (e && e.message ? e.message : String(e)), 'err');
    }
  }

  async function doBatchTrigger(targets) {
    if (targets.length === 0) return;
    state.busy = true;
    const okList = [];
    const failList = [];
    for (const job of targets) {
      try {
        const r = await client.triggerBuild(jobPathOf(job.name), []);
        addRecent(job.name);
        previewCache.delete(job.name);
        okList.push({ name: job.name, queueId: r.queueId });
      } catch (e) {
        failList.push({ name: job.name, error: e && e.message ? e.message : String(e) });
      }
    }
    state.busy = false;
    const okText = okList.map((r) => `${r.name.split('/').pop()}${r.queueId ? '#' + r.queueId : ''}`).join(' ');
    setMessage(
      `批量触发：成功 ${okList.length}${failList.length ? ` · 失败 ${failList.length}` : ''}${okText ? '  ' + okText : ''}${failList.length ? '  (' + failList.map((f) => f.name + ': ' + f.error).join('; ') + ')' : ''}`,
      failList.length ? 'err' : 'ok'
    );
    state.selected.clear();
    await refreshAll({ quiet: true });
  }

  function askConfirm(message, onYes) {
    state.confirm = { message, onYes };
    requestRender();
  }

  function openActionMenu(job) {
    state.menu = { title: `${job.name} · 选择操作`, items: JOB_ACTIONS, index: 0, job };
    requestRender();
  }

  async function runJobAction(job, action) {
    if (action === 'close') return;
    if (action === 'open') {
      if (openInBrowser(job.url)) setMessage(`已在浏览器打开: ${job.url}`, 'ok');
      else setMessage('该任务没有 URL 信息', 'err');
      return;
    }
    if (action === 'stop') {
      let last;
      try {
        last = await client.getBuild(jobPathOf(job.name), 'lastBuild');
      } catch (e) {
        if (e && e.exitCode === ExitCode.NotFound) {
          setMessage('该任务还没有构建记录', 'info');
          return;
        }
        setMessage('查询构建失败: ' + (e && e.message ? e.message : String(e)), 'err');
        return;
      }
      if (!last.building) {
        setMessage(`#${last.number} 当前没有在构建（${last.result ?? '未知'}）`, 'info');
        return;
      }
      askConfirm(`确认停止\n${job.name}\n#${last.number} 的构建？`, async () => {
        try {
          await client.stopBuild(jobPathOf(job.name), last.number);
          setMessage(`已发送停止请求: ${job.name} #${last.number}`, 'ok');
          previewCache.delete(job.name);
          await refreshAll({ quiet: true });
        } catch (e) {
          setMessage('停止失败: ' + (e && e.message ? e.message : String(e)), 'err');
        }
      });
      return;
    }
    if (action === 'build') {
      const defs = await client.getJobParams(jobPathOf(job.name)).catch(() => []);
      if (defs.length > 0) {
        await suspendRun(() => interactiveBuild(job, { param: [], wait: false, follow: false, timeout: 1800 }, cfg, globalOpts), { pauseAfter: false });
        previewCache.delete(job.name);
        await refreshAll({ quiet: true });
      } else {
        await doTriggerOne(job);
      }
      return;
    }
    const map = {
      'build-wait': () => interactiveBuild(job, { param: [], wait: true, follow: false, timeout: 1800 }, cfg, globalOpts),
      'build-follow': () => interactiveBuild(job, { param: [], wait: true, follow: true, timeout: 1800 }, cfg, globalOpts),
      status: () => statusCommand(job.name, undefined, cfg, globalOpts),
      log: () => logCommand(job.name, undefined, { follow: false }, cfg, globalOpts),
      'log-follow': () => logCommand(job.name, undefined, { follow: true }, cfg, globalOpts),
      params: () => paramsCommand(job.name, cfg, globalOpts),
      info: () => infoCommand(job.name, cfg, globalOpts),
    };
    if (map[action]) {
      await suspendRun(map[action], { pauseAfter: true });
      previewCache.delete(job.name);
    }
  }

  // ---------- 键盘处理 ----------

  function toggleTab() {
    state.tab = state.tab === 'jobs' ? 'queue' : 'jobs';
    state.menu = null;
    state.confirm = null;
    if (state.tab === 'jobs') schedulePreview(50);
    requestRender();
  }

  function onKeypress(str, key) {
    if (state.suspended || state.quit) return;
    key = key || {};
    if (key.ctrl && key.name === 'c') {
      quitTui();
      return;
    }

    // 确认框
    if (state.confirm) {
      const yes = key.name === 'y' || (str && str.toLowerCase() === 'y');
      const no = key.name === 'n' || key.name === 'escape' || (str && str.toLowerCase() === 'n');
      if (yes) {
        const c = state.confirm;
        state.confirm = null;
        requestRender();
        Promise.resolve(c.onYes()).catch((e) => setMessage('错误: ' + (e && e.message ? e.message : String(e)), 'err'));
      } else if (no) {
        state.confirm = null;
        requestRender();
      }
      return;
    }

    // 操作菜单
    if (state.menu) {
      const m = state.menu;
      const submit = () => {
        const item = m.items[m.index];
        state.menu = null;
        requestRender();
        runJobAction(m.job, item.value).catch((e) => setMessage('错误: ' + (e && e.message ? e.message : String(e)), 'err'));
      };
      if (key.name === 'up' || str === 'k') {
        m.index = (m.index - 1 + m.items.length) % m.items.length;
        requestRender();
      } else if (key.name === 'down' || str === 'j') {
        m.index = (m.index + 1) % m.items.length;
        requestRender();
      } else if (/^[1-9]$/.test(str || '')) {
        const i = Number(str) - 1;
        if (i >= 0 && i < m.items.length) {
          m.index = i;
          submit();
        }
      } else if (key.name === 'return' || key.name === 'enter') {
        submit();
      } else if (key.name === 'escape') {
        state.menu = null;
        requestRender();
      }
      return;
    }

    // 过滤输入
    if (state.filterEditing) {
      if (key.name === 'return' || key.name === 'enter') {
        state.filterEditing = false;
        requestRender();
      } else if (key.name === 'escape') {
        state.filter = state.filterBeforeEdit;
        state.filterEditing = false;
        state.cursor = 0;
        state.scroll = 0;
        schedulePreview();
        requestRender();
      } else if (key.name === 'backspace') {
        state.filter = [...state.filter].slice(0, -1).join('');
        state.cursor = 0;
        state.scroll = 0;
        schedulePreview(200);
        requestRender();
      } else if (str && str.length > 0 && !key.ctrl && !key.meta && key.name !== 'tab') {
        state.filter += str;
        state.cursor = 0;
        state.scroll = 0;
        schedulePreview(200);
        requestRender();
      }
      return;
    }

    // 全局：切页 / 数值键切页 / 退出 / 刷新
    if (key.name === 'tab' || (str === '1' && state.tab !== 'jobs') || (str === '2' && state.tab !== 'queue')) {
      toggleTab();
      return;
    }
    if (str === 'q' && !key.ctrl) {
      quitTui();
      return;
    }
    if (str === 'r' && !key.ctrl) {
      void refreshAll();
      return;
    }

    if (state.tab === 'jobs') {
      const page = Math.max(1, Math.floor((process.stdout.rows || 30) - 7));
      if (key.name === 'up' || str === 'k') return moveCursor(-1);
      if (key.name === 'down' || str === 'j') return moveCursor(1);
      if (key.name === 'pageup') return moveCursor(-page);
      if (key.name === 'pagedown') return moveCursor(page);
      if (key.name === 'home') {
        state.cursor = 0;
        schedulePreview();
        return requestRender();
      }
      if (key.name === 'end') {
        state.cursor = Math.max(0, viewJobs().length - 1);
        schedulePreview();
        return requestRender();
      }
      if (str === '/') {
        state.filterEditing = true;
        state.filterBeforeEdit = state.filter;
        return requestRender();
      }
      if (key.name === 'return' || key.name === 'enter') {
        const job = currentJob();
        if (job) openActionMenu(job);
        return;
      }
      if (key.name === 'space' || str === ' ') {
        const job = currentJob();
        if (!job) return;
        if (state.selected.has(job.name)) state.selected.delete(job.name);
        else state.selected.add(job.name);
        moveCursor(1);
        return;
      }
      if (str === 's' && !key.ctrl) {
        const job = currentJob();
        if (!job) return;
        toggleFavorite(job.name);
        const idx = viewJobs().findIndex((j) => j.name === job.name);
        if (idx >= 0) state.cursor = idx;
        setMessage(state.favorites.includes(job.name) ? `已收藏: ${job.name}` : `已取消收藏: ${job.name}`, 'ok');
        schedulePreview();
        return;
      }
      if (str === 'b' && !key.ctrl) {
        const view = viewJobs();
        const targets = state.selected.size > 0 ? view.filter((j) => state.selected.has(j.name)) : currentJob() ? [currentJob()] : [];
        if (targets.length === 0) return;
        const listed = targets.slice(0, 8).map((j) => '  · ' + j.name).join('\n');
        const more = targets.length > 8 ? `\n  … 共 ${targets.length} 个` : '';
        askConfirm(`确认触发 ${targets.length} 个任务?\n${listed}${more}\n（参数化任务将使用默认参数）`, () => doBatchTrigger(targets));
        return;
      }
      return;
    }

    // 队列标签页
    if (state.tab === 'queue') {
      const n = state.queueItems.length;
      if (key.name === 'up' && n > 0) {
        state.queueCursor = (state.queueCursor - 1 + n) % n;
        requestRender();
      } else if (key.name === 'down' && n > 0) {
        state.queueCursor = (state.queueCursor + 1) % n;
        requestRender();
      } else if (key.name === 'return' || key.name === 'enter') {
        const it = state.queueItems[state.queueCursor];
        if (it && it.job) {
          state.tab = 'jobs';
          state.filter = it.job;
          state.cursor = 0;
          state.scroll = 0;
          schedulePreview(50);
          requestRender();
        }
      }
    }
  }

  // ---------- 终端控制 ----------

  function enterAltHideCursor() {
    out('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H');
  }
  function showCursorLeaveAlt() {
    out('\x1b[?25h\x1b[?1049l');
  }
  let resolveDone = null;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });
  function cleanup() {
    try {
      if (tickTimer) clearInterval(tickTimer);
      if (autoTimer) clearInterval(autoTimer);
      if (previewTimer) clearTimeout(previewTimer);
      process.stdin.removeListener('keypress', onKeypress);
      process.stdout.removeListener('resize', requestRender);
      process.stdin.setRawMode(false);
      process.stdin.pause();
    } catch {
      /* ignore */
    }
    showCursorLeaveAlt();
  }
  function quitTui() {
    if (state.quit) return;
    state.quit = true;
    cleanup();
    if (resolveDone) resolveDone();
  }

  // ---------- 启动 ----------

  enterAltHideCursor();
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('keypress', onKeypress);
  process.stdout.on('resize', requestRender);

  render();
  await refreshAll({ quiet: true });
  schedulePreview(50);
  tickTimer = setInterval(() => requestRender(), 1000);
  autoTimer = setInterval(() => {
    if (!state.suspended && !state.quit && !state.refreshing) void refreshAll({ quiet: true });
  }, refreshMs);

  await done;
}
