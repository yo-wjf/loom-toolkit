import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { getModuleConfig, CONFIG_PATH } from '../../core/config.js';

const HOME = homedir();

/**
 * 统一配置：~/.loomrc → modules.workspace
 * 向后兼容 gtw：仍会读取 ~/.gtwrc 和 GTW_* 环境变量（优先级：环境变量 > ~/.loomrc > ~/.gtwrc > 默认值）
 */
export const RC_FILE_PATH = CONFIG_PATH;
export const LEGACY_RC_PATH = join(HOME, '.gtwrc');

export const DEFAULTS = {
  worktreeRoot: join(HOME, 'Documents', 'workspace', 'worktree'),
  defaultBranch: 'main',
  editor: '',
  terminal: '',
  initCmd: '',
  cloneUrls: [],
  summaryPromptFile: '',
};

export function expandHome(value) {
  const v = String(value);
  if (v.startsWith('~/') || v === '~') return v.replace(/^~/, HOME);
  return v.replace(/\$HOME/g, HOME);
}

function stripQuotes(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** 解析 gtw 的 bash 风格 ~/.gtwrc（export KEY="value" / KEY=( items )） */
export function parseRc(content) {
  const scalars = {};
  const arrays = {};
  const lines = content.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) {
      i++;
      continue;
    }
    const arrayMatch = raw.match(/^(?:export\s+)?([A-Z_][A-Z0-9_]*)=\(\s*(.*)$/);
    if (arrayMatch) {
      const key = arrayMatch[1];
      let buffer = arrayMatch[2];
      const items = [];
      let closed = false;
      while (!closed) {
        const closeIdx = buffer.indexOf(')');
        if (closeIdx >= 0) {
          buffer = buffer.slice(0, closeIdx);
          closed = true;
        }
        const tokenRegex = /"([^"]*)"|'([^']*)'|(\S+)/g;
        let match;
        while ((match = tokenRegex.exec(buffer)) !== null) {
          const token = match[1] ?? match[2] ?? match[3];
          if (token && !token.startsWith('#')) items.push(token);
        }
        if (!closed) {
          i++;
          if (i >= lines.length) break;
          buffer = lines[i];
        }
      }
      arrays[key] = items;
      i++;
      continue;
    }
    const scalarMatch = raw.match(/^(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (scalarMatch) {
      scalars[scalarMatch[1]] = stripQuotes(scalarMatch[2]);
    }
    i++;
  }
  return { scalars, arrays };
}

export function loadConfig() {
  const cfg = { ...DEFAULTS, cloneUrls: [...DEFAULTS.cloneUrls] };

  // 1) 旧 ~/.gtwrc（向后兼容）
  if (existsSync(LEGACY_RC_PATH)) {
    try {
      const parsed = parseRc(readFileSync(LEGACY_RC_PATH, 'utf8'));
      const s = parsed.scalars;
      if (s.GTW_WORKTREE_ROOT) cfg.worktreeRoot = expandHome(s.GTW_WORKTREE_ROOT);
      if (s.GTW_DEFAULT_BRANCH) cfg.defaultBranch = s.GTW_DEFAULT_BRANCH;
      if (s.GTW_EDITOR !== undefined) cfg.editor = s.GTW_EDITOR;
      if (s.GTW_TERMINAL !== undefined) cfg.terminal = s.GTW_TERMINAL;
      if (s.GTW_INIT_CMD !== undefined) cfg.initCmd = s.GTW_INIT_CMD;
      if (parsed.arrays.GTW_CLONE_URLS) cfg.cloneUrls = parsed.arrays.GTW_CLONE_URLS;
    } catch {
      /* 旧配置解析失败不影响使用，可在 loom ws init 重新生成 */
    }
  }

  // 2) loom 统一配置：~/.loomrc → modules.workspace
  const m = getModuleConfig('workspace');
  if (m.worktreeRoot) cfg.worktreeRoot = expandHome(m.worktreeRoot);
  if (m.defaultBranch) cfg.defaultBranch = String(m.defaultBranch);
  if (m.editor !== undefined) cfg.editor = String(m.editor);
  if (m.terminal !== undefined) cfg.terminal = String(m.terminal);
  if (m.initCmd !== undefined) cfg.initCmd = String(m.initCmd);
  if (Array.isArray(m.cloneUrls)) cfg.cloneUrls = m.cloneUrls.map(String).filter(Boolean);
  if (m.summaryPromptFile) cfg.summaryPromptFile = expandHome(String(m.summaryPromptFile));

  // 3) 环境变量（沿用 gtw 的 GTW_* 变量）
  if (process.env.GTW_WORKTREE_ROOT) cfg.worktreeRoot = expandHome(process.env.GTW_WORKTREE_ROOT);
  if (process.env.GTW_DEFAULT_BRANCH) cfg.defaultBranch = process.env.GTW_DEFAULT_BRANCH;
  if (process.env.GTW_EDITOR !== undefined) cfg.editor = process.env.GTW_EDITOR;
  if (process.env.GTW_TERMINAL !== undefined) cfg.terminal = process.env.GTW_TERMINAL;
  if (process.env.GTW_INIT_CMD !== undefined) cfg.initCmd = process.env.GTW_INIT_CMD;
  if (process.env.GTW_CLONE_URLS) {
    cfg.cloneUrls = process.env.GTW_CLONE_URLS.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (process.env.GTW_SUMMARY_PROMPT_FILE) cfg.summaryPromptFile = expandHome(process.env.GTW_SUMMARY_PROMPT_FILE);

  return cfg;
}

export function isNonInteractive() {
  return (
    process.env.GTW_NON_INTERACTIVE === '1' ||
    process.env.LOOM_NON_INTERACTIVE === '1' ||
    !process.stdin.isTTY
  );
}