import { requireAuth } from '../client.js';
import { cliError, ExitCode, dryRunNotice, info, jsonResult, quietResult } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { waitBuildDone } from '../wait.js';
import { isNonInteractive } from '../../../core/config.js';
import { askConfirm } from '../../../core/prompt.js';

export async function stopCommand(rawJob, buildArg, cfg, globalOpts) {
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

  const st = await client.getBuild(jp, number);
  if (!st.building) {
    info(`任务 [${job}] #${number} 当前没有在构建（状态: ${st.result}），无需停止`);
    quietResult(st.result || 'NOT_BUILDING');
    jsonResult({ ok: true, job, number, stopped: false, building: false, result: st.result ?? null, reason: 'not_building' });
    return;
  }

  if (globalOpts.dryRun) {
    dryRunNotice(`将停止 ${job} #${number}`);
    jsonResult({ ok: true, dryRun: true, job, number, wouldStop: true });
    return;
  }

  if (!globalOpts.yes) {
    if (globalOpts.json || isNonInteractive()) {
      throw cliError('非交互模式下停止构建请加 --yes（跳过确认）', ExitCode.UserError);
    }
    const ok = await askConfirm(`确定要停止 ${job} #${number} 吗？`, false);
    if (!ok) {
      info('已取消');
      return;
    }
  }

  await client.stopBuild(jp, number);
  info('已发送停止请求，等待构建结束...');
  const b = await waitBuildDone(client, jp, number, job, 120);

  quietResult(b.result || 'UNKNOWN');
  info(`已停止: ${job} #${number}  结果: ${b.result}`);
  jsonResult({ ok: true, job, number, stopped: true, building: false, result: b.result ?? null });
}