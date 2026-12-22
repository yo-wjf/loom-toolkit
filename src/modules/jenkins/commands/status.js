import { requireAuth } from '../client.js';
import { cliError, ExitCode, jsonResult, out, quietResult } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { formatDuration, formatTime, resultLabel } from '../format.js';

export async function statusCommand(rawJob, buildArg, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const job = await resolveJob(client, rawJob, globalOpts);
  const jp = jobPathOf(job);

  let target = 'lastBuild';
  if (buildArg !== undefined) {
    if (!/^\d+$/.test(String(buildArg))) throw cliError(`构建号应为数字: ${buildArg}`, ExitCode.UserError);
    target = String(buildArg);
  }

  let b;
  try {
    b = await client.getBuild(jp, target);
  } catch (e) {
    if (e.exitCode === ExitCode.NotFound && target === 'lastBuild') {
      throw cliError(`任务 [${job}] 还没有构建记录`, ExitCode.NotFound);
    }
    throw e;
  }

  if (globalOpts.quiet) {
    quietResult(b.building ? 'BUILDING' : b.result || 'UNKNOWN');
    return;
  }

  const state = b.building ? 'BUILDING (构建中)' : `${b.result} (${resultLabel(b.result)})`;
  out(`任务: ${job}`);
  out(`构建: #${b.number}  ${b.displayName || ''}`);
  out(`状态: ${state}`);
  if (!b.building) out(`耗时: ${formatDuration(b.duration)}`);
  out(`时间: ${formatTime(b.timestamp)}`);
  if (b.url) out(`链接: ${b.url}`);

  jsonResult({
    ok: true,
    job,
    number: b.number,
    result: b.result ?? null,
    building: Boolean(b.building),
    duration: b.duration ?? 0,
    timestamp: b.timestamp ?? null,
    url: b.url || '',
    displayName: b.displayName || '',
  });
}