import { requireAuth } from '../client.js';
import { cliError, ExitCode, dryRunNotice, info, jsonResult, quietResult, success, warn } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { formatDuration, resultLabel } from '../format.js';
import { waitQueueToBuild, waitBuildDone, followConsole } from '../wait.js';

export async function buildCommand(rawJob, opts, cfg, globalOpts) {
  const client = requireAuth(cfg);

  const params = Array.isArray(opts.param) ? opts.param : [];
  for (const kv of params) {
    if (!String(kv).includes('=')) {
      throw cliError(`-p 参数格式应为 key=value，例如 -p env=test（收到: ${kv}）`, ExitCode.UserError);
    }
  }
  const timeout = opts.timeout === undefined ? 1800 : Number(opts.timeout);
  if (!Number.isFinite(timeout) || timeout <= 0) throw cliError(`--timeout 应为正整数秒数: ${opts.timeout}`, ExitCode.UserError);
  const follow = Boolean(opts.follow);
  const wait = Boolean(opts.wait) || follow;

  const job = await resolveJob(client, rawJob, globalOpts);
  const jp = jobPathOf(job);

  if (globalOpts.dryRun) {
    dryRunNotice(`将触发 ${job}${params.length ? ' 参数: ' + params.join(' ') : ''}${wait ? '（并等待完成）' : ''}`);
    jsonResult({ ok: true, dryRun: true, job, params, wait });
    return;
  }

  const trig = await client.triggerBuild(jp, params);
  if (trig.usedDefaults) info('（该任务需要参数，已按默认值触发；要指定参数请用 -p key=value）');
  const queueId = trig.queueId;

  if (!wait) {
    if (globalOpts.quiet) quietResult(queueId ?? '');
    else success(`已触发 ${job}${queueId ? `（队列号 #${queueId}）` : ''}`);
    jsonResult({ ok: true, job, queueId, queueUrl: trig.queueUrl, waiting: false });
    return;
  }
  if (!queueId) throw cliError('服务器没有返回队列号，无法等待构建结果（可稍后用  loom jk status 查看）', ExitCode.SystemError);

  info(`已触发 ${job}（队列号 #${queueId}），等待排队...`);
  const buildNo = await waitQueueToBuild(client, queueId, timeout);
  info(`开始构建: ${job} #${buildNo}`);

  let b;
  if (follow) b = await followConsole(client, jp, buildNo);
  else b = await waitBuildDone(client, jp, buildNo, job, timeout);

  if (globalOpts.quiet) quietResult(buildNo);

  const dur = formatDuration(b.duration);
  if (String(b.result) === 'SUCCESS') success(`构建成功: ${job} #${buildNo}  耗时 ${dur}`);
  else warn(`构建结束: ${job} #${buildNo}  结果: ${b.result} (${resultLabel(b.result)})  耗时 ${dur}`);
  if (b.url) info(`链接: ${b.url}`);

  jsonResult({
    ok: true,
    job,
    queueId,
    buildNumber: buildNo,
    result: b.result ?? null,
    building: false,
    duration: b.duration ?? 0,
    timestamp: b.timestamp ?? null,
    url: b.url || '',
    displayName: b.displayName || '',
  });

  if (String(b.result) !== 'SUCCESS') process.exitCode = ExitCode.UserError;
}