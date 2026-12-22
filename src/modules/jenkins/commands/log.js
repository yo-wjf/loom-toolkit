import { requireAuth } from '../client.js';
import { cliError, ExitCode, info, jsonResult } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { followConsole } from '../wait.js';
import { resultLabel } from '../format.js';

export async function logCommand(rawJob, buildArg, opts, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const job = await resolveJob(client, rawJob, globalOpts);
  const jp = jobPathOf(job);

  let number;
  if (buildArg !== undefined) {
    if (!/^\d+$/.test(String(buildArg))) throw cliError(`构建号应为数字: ${buildArg}`, ExitCode.UserError);
    number = Number(buildArg);
  } else {
    let lb;
    try {
      lb = await client.getBuild(jp, 'lastBuild');
    } catch (e) {
      if (e.exitCode === ExitCode.NotFound) throw cliError(`任务 [${job}] 还没有构建记录`, ExitCode.NotFound);
      throw e;
    }
    number = Number(lb.number);
  }

  if (opts.follow) {
    if (globalOpts.json) throw cliError('--json 不支持与 --follow 同时使用', ExitCode.UserError);
    info(`正在跟踪 ${job} #${number} 的控制台输出（Ctrl+C 退出）...`);
    const b = await followConsole(client, jp, number);
    info(`--- 构建结束: ${b.result} (${resultLabel(b.result)}) ---`);
    return;
  }

  const text = await client.getConsoleText(jp, number);
  if (globalOpts.json) {
    jsonResult({ ok: true, job, number, text });
    return;
  }
  process.stdout.write(text.endsWith('\n') || text === '' ? text : text + '\n');
}