import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Command, Option } from 'commander';

import { configureFromCommand } from './core/run.js';
import { warn } from './core/logger.js';
import { getPlugins } from './core/config.js';
import { registerModulesCommand } from './commands/modules.js';
import { registerDoctorCommand } from './commands/doctor.js';
import { registerInstallCommand } from './commands/install.js';
import { registerUpgradeCommand } from './commands/upgrade.js';
import { jenkinsModule } from './modules/jenkins/index.js';
import { workspaceModule } from './modules/workspace/index.js';

const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
const VERSION = JSON.parse(readFileSync(pkgPath, 'utf-8')).version;

// 模块级 -i 快捷方式：`loom jk -i [...]` ≡ `loom jk init [...]`，`loom ws -i` ≡ `loom ws init`（也支持 --init）
const INIT_SHORTCUT_MODULES = new Set(['jk', 'jenkins', 'ws', 'workspace', 'gtw']);
function normalizeArgv(argv) {
  const args = argv.slice();
  for (let i = 2; i < args.length - 1; i++) {
    if (INIT_SHORTCUT_MODULES.has(args[i]) && (args[i + 1] === '-i' || args[i + 1] === '--init')) {
      args[i + 1] = 'init';
      break;
    }
  }
  return args;
}

export async function main(argv = process.argv) {
  const program = new Command();
  program
    .name('loom')
    .description('loom — 可扩展的研发工具箱 CLI（内置 Jenkins / 工作空间模块，支持插件）')
    .version(VERSION)
    .addOption(new Option('--json', '以 JSON 格式输出结构化数据(stdout)').default(false))
    .addOption(new Option('-y, --yes', '跳过所有交互式确认').default(false))
    .addOption(new Option('-q, --quiet', '只输出关键结果(如构建号/工作空间路径)').default(false))
    .addOption(new Option('-v, --verbose', '输出 HTTP 请求、git 命令等调试信息').default(false))
    .addOption(new Option('--dry-run', '只打印将要执行的操作,不实际改动').default(false))
    .addOption(new Option('--no-interactive', '禁用交互式选择器，只输出纯文本（脚本 / 管道用）'))
    .hook('preAction', (thisCommand) => {
      configureFromCommand(thisCommand);
    });

  const modules = [jenkinsModule, workspaceModule];
  for (const m of modules) m.register(program);

  // 外部插件：~/.loomrc 的 plugins 数组或 LOOM_PLUGINS 环境变量（npm 包名）
  let pluginNames = [];
  try {
    pluginNames = getPlugins();
  } catch (e) {
    warn(`读取插件配置失败: ${e.message}`);
  }
  for (const name of pluginNames) {
    try {
      const mod = await import(name);
      const plugin = (mod && mod.default) || mod;
      if (plugin && typeof plugin.register === 'function') {
        plugin.register(program);
        modules.push({ origin: 'plugin', aliases: [], description: '', ...plugin });
      } else {
        warn(`插件 ${name} 未导出 register(program) 函数，已跳过`);
      }
    } catch (e) {
      warn(`加载插件 ${name} 失败: ${e.message}`);
    }
  }

  registerModulesCommand(program, modules);
  registerDoctorCommand(program, modules);
  registerInstallCommand(program);
  registerUpgradeCommand(program);

  await program.parseAsync(normalizeArgv(argv));
}