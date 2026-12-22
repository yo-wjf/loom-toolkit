import { jsonResult, info } from '../core/logger.js';
import { getGlobalOptions, withErrorHandling } from '../core/run.js';

export function registerModulesCommand(program, modules) {
  program
    .command('modules')
    .alias('module')
    .description('列出已加载的模块（内置模块 + 配置的插件）')
    .action(async (_opts, cmd) => {
      const global = getGlobalOptions(cmd);
      await withErrorHandling(async () => {
        const rows = modules.map((m) => {
          let configured = true;
          try {
            configured = m.isConfigured ? Boolean(m.isConfigured()) : true;
          } catch {
            configured = false;
          }
          return {
            name: m.name,
            aliases: m.aliases || [],
            description: m.description || '',
            origin: m.origin || 'builtin',
            configured,
          };
        });
        if (global.json) {
          jsonResult(rows);
          return;
        }
        if (rows.length === 0) {
          info('没有加载任何模块');
          return;
        }
        for (const r of rows) {
          const alias = r.aliases.length ? ` (${r.aliases.join(', ')})` : '';
          const state = r.configured ? '已配置' : '未配置';
          process.stdout.write(`${r.name}${alias}  [${state}]  ${r.description}\n`);
        }
      });
    });
}