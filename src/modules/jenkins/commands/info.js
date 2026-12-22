import { requireAuth } from '../client.js';
import { jsonResult, out } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { statusOf, statusText, formatDuration, formatTime, resultLabel } from '../format.js';

const TREE =
  'name,displayName,fullName,url,color,description,buildable,inQueue,nextBuildNumber,' +
  'lastBuild[number,result,building,duration,timestamp,url,displayName],' +
  'lastSuccessfulBuild[number,result],lastFailedBuild[number,result]';

export async function infoCommand(rawJob, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const job = await resolveJob(client, rawJob, globalOpts);
  const j = await client.getJson(`${jobPathOf(job)}/api/json?tree=${encodeURIComponent(TREE)}`, job);
  const last = j.lastBuild || null;
  const st = statusOf(j.color);

  if (globalOpts.quiet) {
    process.stdout.write(j.url || job);
    process.stdout.write('\n');
    return;
  }
  out(`任务:     ${j.fullName || job}`);
  out(`状态:     ${statusText(j.color)}`);
  out(`可构建:   ${j.buildable ? '是' : '否'}${j.inQueue ? '（队列中）' : ''}`);
  if (j.description) out(`描述:     ${String(j.description).replace(/\s+/g, ' ').trim()}`);
  out(`地址:     ${j.url || ''}`);
  if (last) {
    const state = last.building ? 'BUILDING (构建中)' : `${last.result} (${resultLabel(last.result)})`;
    out(`最近构建: #${last.number}  ${state}  ${formatDuration(last.duration)}  ${formatTime(last.timestamp)}`);
  } else {
    out('最近构建: 无');
  }
  if (j.lastSuccessfulBuild) out(`最近成功: #${j.lastSuccessfulBuild.number}`);
  if (j.lastFailedBuild) out(`最近失败: #${j.lastFailedBuild.number}`);

  jsonResult({
    ok: true,
    name: job,
    fullName: j.fullName || job,
    url: j.url || '',
    color: j.color || '',
    status: st.label + (st.building ? '·构建中' : ''),
    description: j.description || '',
    buildable: Boolean(j.buildable),
    inQueue: Boolean(j.inQueue),
    nextBuildNumber: j.nextBuildNumber ?? null,
    lastBuild: last,
    lastSuccessfulBuild: j.lastSuccessfulBuild || null,
    lastFailedBuild: j.lastFailedBuild || null,
  });
}