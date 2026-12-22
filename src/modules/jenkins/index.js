import { loadJenkinsConfig } from './config.js';
import { withJenkinsAuth } from './ensure.js';
import { getGlobalOptions, withErrorHandling } from '../../core/run.js';
import { initCommand } from './commands/init.js';
import { whoamiCommand } from './commands/whoami.js';
import { jobsCommand } from './commands/jobs.js';
import { infoCommand } from './commands/info.js';
import { paramsCommand } from './commands/params.js';
import { buildCommand } from './commands/build.js';
import { statusCommand } from './commands/status.js';
import { logCommand } from './commands/log.js';
import { stopCommand } from './commands/stop.js';
import { queueCommand } from './commands/queue.js';
import { apiCommand } from './commands/api.js';
import { doctorCommand } from './commands/doctor.js';
import { canUseInteractive, interactiveJobs, interactiveBuild, pickJob } from './interactive.js';
import { runJenkinsTui } from './tui.js';

function collect(value, previous) {
  return previous.concat([value]);
}

export const jenkinsModule = {
  name: 'jenkins',
  aliases: ['jk'],
  description: 'Jenkins：登录、列任务、触发构建、看状态、追日志',
  origin: 'builtin',
  isConfigured() {
    const c = loadJenkinsConfig();
    return Boolean(c.url && c.user && c.token);
  },
  register(program) {
    const jk = program
      .command('jenkins')
      .aliases(['jk'])
      .description('Jenkins：登录、列任务、触发构建、看状态、追日志')
      .addHelpText('after', '\n快捷方式: loom jk -i  等同于  loom jk init（登录向导）\n');

    jk.command('init')
      .alias('login')
      .description('登录向导：配置 Jenkins 地址 / 用户名 / API Token 并保存到 ~/.loomrc')
      .option('-u, --user <name>', 'Jenkins 用户名')
      .option('-t, --token <token>', 'API Token（推荐交互式输入，避免留在命令历史里）')
      .option('--url <url>', 'Jenkins 地址（必填，例如 http://jenkins.example.com）')
      .option('-f, --force', '跳过确认直接覆盖现有配置')
      .action(async (opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => initCommand(opts, global));
      });

    jk.command('whoami')
      .description('查看当前登录用户和权限')
      .action(async (_opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => withJenkinsAuth(global, (cfg) => whoamiCommand(cfg, global)));
      });

    jk.command('jobs [keyword]')
      .alias('ls')
      .description('列出任务（可按关键字过滤）；交互终端下进入选择器（↑↓ 移动、输入过滤、Enter 进入操作菜单），管道/--json/--no-interactive 时输出纯列表')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            if (canUseInteractive(global)) return interactiveJobs(keyword, cfg, global);
            return jobsCommand(keyword, cfg, global);
          })
        );
      });

    jk.command('info <job>')
      .description('查看任务详情（状态、最近构建、地址等）；任务名支持模糊匹配')
      .action(async (job, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => withJenkinsAuth(global, (cfg) => infoCommand(job, cfg, global)));
      });

    jk.command('params <job>')
      .description('查看任务的构建参数（配合 loom jk build -p 使用）')
      .action(async (job, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => withJenkinsAuth(global, (cfg) => paramsCommand(job, cfg, global)));
      });

    jk.command('build [job]')
      .alias('b')
      .description('触发构建；-p 传参数，-w 等待完成，-f 等待并实时看日志；不传任务名时在交互终端里弹出选择器')
      .option('-p, --param <key=value>', '构建参数，可重复: -p env=test -p version=1.2.3', collect, [])
      .option('-w, --wait', '等待构建完成并输出结果')
      .option('-f, --follow', '等待并实时输出控制台日志（隐含 -w）')
      .option('--timeout <seconds>', '等待超时秒数', '1800')
      .action(async (job, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            if (job) return buildCommand(job, opts, cfg, global);
            if (!canUseInteractive(global)) return buildCommand(job, opts, cfg, global); // 走原有的「缺少任务名」报错
            const picked = await pickJob(cfg, global, '选择要构建的任务');
            if (!picked) return;
            return interactiveBuild(picked, opts, cfg, global);
          })
        );
      });

    jk.command('status [job] [build]')
      .description('查看构建状态（默认最近一次构建；build 为构建号）；不传任务名时交互选择')
      .action(async (job, build, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            let target = job;
            if (!target && canUseInteractive(global)) {
              const picked = await pickJob(cfg, global, '选择要查看状态的任务');
              if (!picked) return;
              target = picked.name;
            }
            return statusCommand(target, build, cfg, global);
          })
        );
      });

    jk.command('log [job] [build]')
      .description('查看控制台日志（默认最近一次构建）；-f 实时跟踪；不传任务名时交互选择')
      .option('-f, --follow', '实时跟踪日志（类似 tail -f），直到构建结束')
      .action(async (job, build, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            let target = job;
            if (!target && canUseInteractive(global)) {
              const picked = await pickJob(cfg, global, '选择要查看日志的任务');
              if (!picked) return;
              target = picked.name;
            }
            return logCommand(target, build, opts, cfg, global);
          })
        );
      });

    jk.command('stop [job] [build]')
      .description('停止正在运行的构建（默认最近一次构建）；需要 --yes 或交互确认；不传任务名时交互选择')
      .action(async (job, build, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            let target = job;
            if (!target && canUseInteractive(global)) {
              const picked = await pickJob(cfg, global, '选择要停止构建的任务');
              if (!picked) return;
              target = picked.name;
            }
            return stopCommand(target, build, cfg, global);
          })
        );
      });

    jk.command('queue')
      .description('查看构建队列')
      .action(async (_opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => withJenkinsAuth(global, (cfg) => queueCommand(cfg, global)));
      });

    jk.command('api <path>')
      .description('直接 GET 任意 Jenkins API 路径（如 /api/json?tree=jobs[name]）')
      .action(async (path, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => withJenkinsAuth(global, (cfg) => apiCommand(path, cfg, global)));
      });

    jk.command('ui [keyword]')
      .alias('tui')
      .description('全屏 TUI：任务列表 + 预览窗 + 队列标签页 + 空格多选批量触发 + 收藏/最近使用 + 定时刷新（需交互终端）')
      .option('--interval <seconds>', '自动刷新间隔秒数', '15')
      .action(async (keyword, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() =>
          withJenkinsAuth(global, async (cfg) => {
            const interval = Number(opts.interval);
            await runJenkinsTui(keyword, cfg, global, { refreshInterval: Number.isFinite(interval) && interval > 0 ? interval : 15 });
          })
        );
      });
    jk.command('doctor')
      .description('检查 Jenkins 模块配置、连通性与认证状态')
      .action(async (_opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(() => doctorCommand(loadJenkinsConfig(), global));
      });
  },
};