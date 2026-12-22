import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import prompts from 'prompts';
import { cliError, ExitCode, info, warn, success, dryRunNotice, jsonResult } from '../../core/logger.js';
import { CONFIG_PATH, configExists, getModuleConfig, setModuleConfig } from '../../core/config.js';
import { isNonInteractive } from './config.js';
import { commandExists } from './engine.js';

const IS_WIN = platform() === 'win32';
const IS_MAC = platform() === 'darwin';

const EDITOR_CHOICES = [
  { title: 'IntelliJ IDEA  (idea)', value: IS_WIN ? 'idea64.exe' : 'idea' },
  { title: 'WebStorm       (webstorm)', value: IS_WIN ? 'webstorm64.exe' : 'webstorm' },
  { title: 'VS Code        (code)', value: 'code' },
  { title: 'Cursor         (cursor)', value: 'cursor' },
  { title: '不配置 / 稍后手动填', value: '' },
];

const TERMINAL_CHOICES = IS_WIN
  ? [
      { title: 'PowerShell       (powershell)', value: 'powershell' },
      { title: 'Windows Terminal (wt)', value: 'wt' },
      { title: '不配置 / 使用系统默认', value: '' },
    ]
  : IS_MAC
    ? [
        { title: 'Ghostty        (ghostty)', value: 'ghostty' },
        { title: 'macOS Terminal (terminal)', value: 'terminal' },
        { title: '不配置 / 使用系统默认', value: '' },
      ]
    : [
        { title: '系统终端        (x-terminal-emulator)', value: 'x-terminal-emulator' },
        { title: 'GNOME Terminal  (gnome-terminal)', value: 'gnome-terminal' },
        { title: '不配置 / 使用系统默认', value: '' },
      ];

function ensureNotEmpty(value) {
  return String(value).trim().length > 0 ? true : '不能为空';
}

/** loom ws init —— 配置 workspace 模块并写入 ~/.loomrc */
export async function initCommand(cfg, opts, globalOpts) {
  if (isNonInteractive() && !globalOpts.yes) {
    throw cliError('非交互模式下请加 --yes 接受默认值，或手动编辑 ~/.loomrc', ExitCode.UserError);
  }
  const existing = getModuleConfig('workspace');
  const hasExisting = Object.keys(existing).length > 0;
  if (hasExisting && !opts.force && !globalOpts.yes) {
    const r = await prompts({
      type: 'confirm',
      name: 'ok',
      message: `配置文件中已有 workspace 配置: ${CONFIG_PATH}。覆盖?`,
      initial: false,
    });
    if (!r.ok) {
      info('已取消，未做修改');
      return;
    }
  }

  info('loom ws init - workspace 模块配置向导');
  info('回车采用 [方括号] 中的默认值');
  info('');
  const defaults = {
    worktreeRoot: cfg.worktreeRoot,
    defaultBranch: cfg.defaultBranch || 'main',
    editor: cfg.editor || '',
    terminal: cfg.terminal || '',
    initCmd: cfg.initCmd || '',
    cloneUrls: cfg.cloneUrls.length > 0 ? cfg.cloneUrls : [''],
  };

  let answers;
  if (globalOpts.yes) {
    answers = {
      worktreeRoot: defaults.worktreeRoot,
      defaultBranch: defaults.defaultBranch,
      editor: defaults.editor,
      terminal: defaults.terminal,
      initCmd: defaults.initCmd,
      cloneUrls: defaults.cloneUrls.filter(Boolean),
    };
  } else {
    const askPrompt = async (options) => {
      const res = await prompts(options);
      if (res === undefined || res.value === undefined) throw cliError('用户取消', ExitCode.UserError);
      return res.value;
    };

    const worktreeRoot = String(
      await askPrompt({
        type: 'text',
        name: 'value',
        message: '独立工作空间存放根目录 (worktreeRoot)',
        initial: defaults.worktreeRoot,
        validate: ensureNotEmpty,
      })
    ).trim();
    const defaultBranch = String(
      await askPrompt({
        type: 'text',
        name: 'value',
        message: '新分支默认基于的分支 (defaultBranch，例如 main / master / pro)',
        initial: defaults.defaultBranch,
        validate: ensureNotEmpty,
      })
    ).trim();

    const editorPresetIdx = EDITOR_CHOICES.findIndex((c) => c.value === defaults.editor);
    let editor = await askPrompt({
      type: 'select',
      name: 'value',
      message: '选择编辑器 (editor)',
      choices: EDITOR_CHOICES,
      initial: editorPresetIdx >= 0 ? editorPresetIdx : 0,
    });
    if (editor && !(await commandExists(editor))) {
      warn(`命令 '${editor}' 不在 PATH 中，loom ws open 将无法工作`);
      info('  - JetBrains: Toolbox → Settings → Tools → Generate shell scripts');
      info('  - VS Code/Cursor: ⌘+Shift+P → Shell Command: Install command in PATH');
      const cont = await prompts({ type: 'confirm', name: 'ok', message: '仍然保留此值?', initial: true });
      if (!cont.ok) editor = '';
    }

    const terminalPresetIdx = TERMINAL_CHOICES.findIndex((c) => c.value === defaults.terminal);
    let terminal = await askPrompt({
      type: 'select',
      name: 'value',
      message: '选择终端 (terminal)',
      choices: TERMINAL_CHOICES,
      initial: terminalPresetIdx >= 0 ? terminalPresetIdx : 0,
    });
    if (terminal && terminal !== 'terminal' && !(await commandExists(terminal))) {
      warn(`命令 '${terminal}' 不在 PATH 中，loom ws cd 将无法打开终端`);
      const cont = await prompts({ type: 'confirm', name: 'ok', message: '仍然保留此值?', initial: true });
      if (!cont.ok) terminal = '';
    }

    const initCmd = String(
      await askPrompt({
        type: 'text',
        name: 'value',
        message: '创建后自动执行的命令 (initCmd，可留空)',
        initial: defaults.initCmd,
      })
    ).trim();
    const cloneUrlsStr = await askPrompt({
      type: 'text',
      name: 'value',
      message: '克隆 URL 前缀（多个用英文逗号分隔，可留空；clone 时会尝试 <前缀>/<service>.git）',
      initial: defaults.cloneUrls.filter(Boolean).join(','),
    });
    const cloneUrls = String(cloneUrlsStr)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    answers = { worktreeRoot, defaultBranch, editor, terminal, initCmd, cloneUrls };
  }

  info('');
  info(`即将写入以下配置到 ${CONFIG_PATH} → modules.workspace:`);
  info('');
  info(JSON.stringify(answers, null, 2).replace(/^/gm, '  '));
  info('');
  if (!globalOpts.yes && !globalOpts.dryRun) {
    const confirmRes = await prompts({ type: 'confirm', name: 'ok', message: '确认写入?', initial: true });
    if (!confirmRes.ok) {
      info('已取消，未做修改');
      return;
    }
  }
  if (globalOpts.dryRun) {
    dryRunNotice(`将写入 ${CONFIG_PATH} 的 modules.workspace`);
    jsonResult({ ok: true, dryRun: true, path: CONFIG_PATH, values: answers });
    return;
  }

  if (configExists()) {
    const backup = `${CONFIG_PATH}.bak`;
    try {
      writeFileSync(backup, readFileSync(CONFIG_PATH));
      info(`已备份原配置文件: ${backup}`);
    } catch {
      warn('备份原配置文件失败，继续写入');
    }
  }
  setModuleConfig('workspace', { ...existing, ...answers });

  if (answers.worktreeRoot && !existsSync(answers.worktreeRoot)) {
    try {
      mkdirSync(answers.worktreeRoot, { recursive: true });
      info(`已创建目录: ${answers.worktreeRoot}`);
    } catch {
      warn(`创建目录失败: ${answers.worktreeRoot}（可稍后手动创建）`);
    }
  }

  success(`配置已写入 ${CONFIG_PATH}`);
  info('运行 loom ws doctor 验证环境');
  jsonResult({ ok: true, path: CONFIG_PATH, values: answers });
}