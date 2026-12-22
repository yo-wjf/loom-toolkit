import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { cliError, ExitCode } from './logger.js';

/** 统一配置文件：~/.loomrc（JSON）；可用 LOOM_CONFIG 指定其它路径 */
export const CONFIG_PATH = process.env.LOOM_CONFIG ? resolve(process.env.LOOM_CONFIG) : join(homedir(), '.loomrc');
export const CONFIG_DISPLAY = '~/.loomrc';

/**
 * 配置结构：
 * {
 *   "version": 1,
 *   "modules": {
 *     "jenkins":   { "url": "...", "user": "...", "token": "..." },
 *     "workspace": { "worktreeRoot": "...", "defaultBranch": "main", "cloneUrls": ["..."] }
 *   },
 *   "plugins": ["loom-plugin-xxx"]
 * }
 */
export function configExists() {
  return existsSync(CONFIG_PATH);
}

export function readRootConfig() {
  if (!existsSync(CONFIG_PATH)) return { version: 1, modules: {} };
  let raw;
  try {
    raw = readFileSync(CONFIG_PATH, 'utf8');
  } catch (e) {
    throw cliError(`无法读取配置文件 ${CONFIG_PATH}：${e.message}`, ExitCode.UserError);
  }
  if (!raw.trim()) return { version: 1, modules: {} };
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw cliError(`配置文件解析失败: ${CONFIG_PATH}（${e.message}）。请修复该文件，或删除后重新运行 init 向导`, ExitCode.UserError);
  }
  if (!data || typeof data !== 'object') data = {};
  if (!data.modules || typeof data.modules !== 'object') data.modules = {};
  if (!data.version) data.version = 1;
  return data;
}

export function writeRootConfig(cfg) {
  const dir = dirname(CONFIG_PATH);
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(CONFIG_PATH, 0o600);
  } catch {
    /* Windows 上忽略 */
  }
}

export function getModuleConfig(name) {
  const cfg = readRootConfig();
  const m = cfg.modules ? cfg.modules[name] : undefined;
  return m && typeof m === 'object' ? m : {};
}

export function setModuleConfig(name, value) {
  const cfg = readRootConfig();
  cfg.modules = cfg.modules || {};
  cfg.modules[name] = value;
  writeRootConfig(cfg);
}

export function getPlugins() {
  const cfg = readRootConfig();
  const list = [];
  if (Array.isArray(cfg.plugins)) list.push(...cfg.plugins.map(String));
  if (process.env.LOOM_PLUGINS) list.push(...process.env.LOOM_PLUGINS.split(',').map((s) => s.trim()).filter(Boolean));
  return [...new Set(list)];
}

export function isNonInteractive() {
  return process.env.LOOM_NON_INTERACTIVE === '1' || !process.stdin.isTTY;
}