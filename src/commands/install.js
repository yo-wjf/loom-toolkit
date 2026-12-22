import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliError, ExitCode, dryRunNotice, success, jsonResult } from '../core/logger.js';
import { getGlobalOptions, withErrorHandling } from '../core/run.js';

export const SUPPORTED_TOOLS = ['claude', 'cursor', 'codex'];

export function toolSkillsRoot(tool) {
  const home = homedir();
  const map = {
    claude: join(home, '.claude', 'skills'),
    cursor: join(home, '.cursor', 'skills'),
    codex: join(home, '.codex', 'skills'),
  };
  return map[tool];
}

export function skillsSourceDir() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'skills');
}

export function registerInstallCommand(program) {
  program
    .command('install <tool>')
    .description('把内置 skill 安装到 AI 工具(claude / cursor / codex)')
    .option('--dir <path>', '覆盖该工具的默认 skill 根目录')
    .action(async (tool, opts, cmd) => {
      const global = getGlobalOptions(cmd);
      await withErrorHandling(async () => {
        if (!SUPPORTED_TOOLS.includes(tool)) {
          throw cliError(`不支持的工具: ${tool}。可选: ${SUPPORTED_TOOLS.join(' / ')}`, ExitCode.UserError);
        }
        const root = opts.dir ? resolve(opts.dir) : toolSkillsRoot(tool);
        const srcDir = skillsSourceDir();
        const skills = existsSync(srcDir)
          ? readdirSync(srcDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
          : [];
        if (skills.length === 0) throw cliError('内置 skills 目录为空', ExitCode.SystemError);

        const plans = skills.map((name) => {
          const to = join(root, name);
          return { name, from: join(srcDir, name), to, action: existsSync(to) ? 'overwrite' : 'create' };
        });
        const conflicts = plans.filter((p) => p.action === 'overwrite');
        if (conflicts.length > 0 && !global.yes && !global.dryRun) {
          throw cliError(`已存在: ${conflicts.map((c) => c.to).join(', ')}\n加 -y 直接覆盖`, ExitCode.UserError);
        }

        if (global.dryRun) {
          for (const p of plans) dryRunNotice(`${p.action === 'overwrite' ? '覆盖' : '安装'} ${p.name} → ${p.to}`);
          jsonResult({ ok: true, dryRun: true, tool, root, installed: plans.map((p) => ({ name: p.name, path: p.to, action: p.action })) });
          return;
        }

        mkdirSync(root, { recursive: true });
        for (const p of plans) {
          if (p.action === 'overwrite') rmSync(p.to, { recursive: true, force: true });
          cpSync(p.from, p.to, { recursive: true });
          success(`已安装 ${p.name} → ${p.to}`);
        }
        jsonResult({ ok: true, tool, root, installed: plans.map((p) => ({ name: p.name, path: p.to, action: p.action })) });
      });
    });
}