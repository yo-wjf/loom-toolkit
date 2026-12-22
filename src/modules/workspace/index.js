import { loadConfig } from './config.js';
import { getGlobalOptions, withErrorHandling } from '../../core/run.js';
import { initCommand } from './init.js';
import {
  ensureGit,
  addCommand,
  removeCommand,
  pruneCommand,
  openCommand,
  cdCommand,
  listCommand,
  searchCommand,
  infoCommand,
  doctorCommand,
  statusCommand,
  syncCommand,
  mrCommand,
  summaryCommand,
} from './engine.js';

export const workspaceModule = {
  name: 'workspace',
  aliases: ['ws', 'gtw'],
  description: '按需求分支管理多服务独立工作空间（由 gtw 迁移）',
  origin: 'builtin',
  isConfigured() {
    return true; // 有默认配置，可用 loom ws init 定制
  },
  register(program) {
    const ws = program
      .command('workspace')
      .aliases(['ws', 'gtw'])
      .description('按需求分支管理多服务独立工作空间（由 gtw 迁移）')
      .addHelpText('after', '\n快捷方式: loom ws -i  等同于  loom ws init（配置向导）\n');

    ws.command('add <service> [branch]')
      .alias('a')
      .description('新建/追加独立工作空间。branch 缺省时从当前目录推断;首次需要描述,可用 --description 提供')
      .option('-d, --description <text>', '需求描述(避免交互式询问)')
      .option('-b, --base-branch <branch>', '基础分支(默认走配置)')
      .option('--no-init', '跳过 initCmd')
      .option('--clone-url <url>', '指定克隆地址(跳过自动尝试)')
      .action(async (service, branch, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await addCommand(service, branch, loadConfig(), opts, global);
        });
      });

    ws.command('remove <service> [keyword]')
      .alias('rm')
      .description('移除单个服务(最后一个自动清空整个分支)。keyword 缺省时从当前目录推断分支')
      .action(async (service, keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await removeCommand(service, keyword, loadConfig(), { yes: global.yes }, global);
        });
      });

    ws.command('prune [keyword]')
      .description('清空整个分支的所有独立工作空间(危险操作)。keyword 缺省时从当前目录推断分支')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await pruneCommand(keyword, loadConfig(), { yes: global.yes }, global);
        });
      });

    ws.command('open <keyword>')
      .alias('o')
      .description('用编辑器打开:支持精确分支名或描述/分支模糊匹配,多匹配时弹选择器')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await openCommand(keyword, loadConfig(), {}, global);
        });
      });

    ws.command('cd <keyword>')
      .description('打开新终端并进入工作空间; --quiet 时只输出目录路径')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await cdCommand(keyword, loadConfig(), global);
        });
      });

    ws.command('list')
      .alias('ls')
      .description('列出所有工作空间')
      .action(async (_opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await listCommand(loadConfig(), global);
        });
      });

    ws.command('search <keyword>')
      .alias('s')
      .description('按描述/分支名搜索(只输出结果,不打开编辑器;打开请用 loom ws open)')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await searchCommand(keyword, loadConfig(), global);
        });
      });

    ws.command('info [keyword]')
      .description('查看分支详细信息;支持分支名/描述模糊匹配,缺省时从当前目录推断')
      .action(async (keyword, _opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await infoCommand(keyword, loadConfig(), global);
        });
      });

    ws.command('init')
      .description('交互式配置向导，写入 ~/.loomrc 的 modules.workspace')
      .option('-f, --force', '已存在则直接覆盖,不再询问')
      .action(async (opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await initCommand(loadConfig(), opts, global);
        });
      });

    ws.command('doctor')
      .description('检查依赖、配置、目录是否就位')
      .option('--fix [tools]', '自动安装缺失的可装工具(glab/lark-cli/claude);不带值修全部,逗号分隔可指定子集')
      .action(async (opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await doctorCommand(loadConfig(), { fix: opts.fix }, global);
        });
      });

    ws.command('status [keyword]')
      .description('查看分支在各服务下的 git 状态;支持分支名/描述模糊匹配,缺省时从当前目录推断')
      .option('--all', '显示索引中所有分支的状态')
      .option('--no-fetch', '跳过 git fetch(默认会先同步远端)')
      .action(async (keyword, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await statusCommand(keyword, loadConfig(), { all: opts.all, noFetch: !opts.fetch }, global);
        });
      });

    ws.command('sync [keyword]')
      .description('把当前分支同步到 origin/<baseBranch>(默认 rebase);支持分支名/描述模糊匹配,缺省时从当前目录推断')
      .option('-b, --base-branch <branch>', '指定基础分支(默认走配置)')
      .option('--strategy <type>', 'rebase | merge', 'rebase')
      .option('--no-fetch', '跳过 git fetch')
      .option('-s, --service <name...>', '只同步指定服务,可多次传入')
      .action(async (keyword, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          const strategy = opts.strategy === 'merge' ? 'merge' : 'rebase';
          await syncCommand(
            keyword,
            loadConfig(),
            { baseBranch: opts.baseBranch, strategy, noFetch: !opts.fetch, services: opts.service },
            global
          );
        });
      });

    ws.command('mr [keyword]')
      .description('为该分支的所有服务创建合并请求,支持分支名或描述模糊匹配,缺省时从当前目录推断;不传 -t 时交互询问 test/pro,非交互默认 pro')
      .option('-t, --target <branch>', 'MR 目标分支(test / pro / 其它);不传则交互询问,非交互默认 pro')
      .option('--no-fetch', '跳过 git fetch')
      .option('--no-wait', '创建后不轮询合并状态,立即返回')
      .option('-s, --service <name...>', '只处理指定服务,可多次传入')
      .action(async (keyword, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await mrCommand(
            keyword,
            loadConfig(),
            { target: opts.target, noFetch: !opts.fetch, noWait: !opts.wait, services: opts.service },
            global
          );
        });
      });

    ws.command('summary [keywords...]')
      .description('生成发版纪要(拉起 claude 子进程):支持多个分支名/描述关键词,合成一篇飞书云文档并发消息')
      .option('--background', '后台运行 claude 子进程,日志写到临时目录,本命令立即返回')
      .action(async (keywords, opts, cmd) => {
        const global = getGlobalOptions(cmd);
        await withErrorHandling(async () => {
          await ensureGit();
          await summaryCommand(keywords, loadConfig(), { background: Boolean(opts.background) }, global);
        });
      });
  },
};