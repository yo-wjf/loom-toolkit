import { CONFIG_DISPLAY, CONFIG_PATH, configExists } from '../core/config.js';
import { jsonResult } from '../core/logger.js';
import { getGlobalOptions, withErrorHandling } from '../core/run.js';

export function registerDoctorCommand(program, modules) {
  program
    .command('doctor')
    .description('检查 loom 运行环境与各模块配置状态（模块详细体检请用 loom <模块> doctor）')
    .action(async (_opts, cmd) => {
      const global = getGlobalOptions(cmd);
      await withErrorHandling(async () => {
        const checks = [];
        checks.push({ name: 'node', ok: true, detail: `Node ${process.version}` });
        const hasCfg = configExists();
        checks.push({
          name: 'config',
          ok: true,
          detail: hasCfg ? `${CONFIG_PATH}` : `${CONFIG_DISPLAY} 尚未创建（各模块使用默认值，可运行各模块 init）`,
        });

        const mods = modules.map((m) => {
          let configured = true;
          try {
            configured = m.isConfigured ? Boolean(m.isConfigured()) : true;
          } catch {
            configured = false;
          }
          return { name: m.name, aliases: m.aliases || [], configured };
        });

        if (global.json) {
          jsonResult({ ok: true, checks, modules: mods });
          return;
        }
        for (const c of checks) {
          process.stdout.write(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}\n`);
        }
        for (const m of mods) {
          const alias = m.aliases.length ? ` (${m.aliases.join(', ')})` : '';
          process.stdout.write(`${m.configured ? '✓' : '✗'} module ${m.name}${alias}: ${m.configured ? '已配置' : '未配置'}\n`);
        }
        process.stdout.write('\n详细体检: loom jk doctor / loom ws doctor\n');
      });
    });
}