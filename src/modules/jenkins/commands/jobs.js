import { requireAuth } from '../client.js';
import { info, jsonResult } from '../../../core/logger.js';
import { getAllJobs } from '../jobs.js';
import { statusText } from '../format.js';

export async function jobsCommand(keyword, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const all = await getAllJobs(client);
  const kw = keyword ? String(keyword).toLowerCase() : '';
  const list = kw ? all.filter((j) => j.name.toLowerCase().includes(kw)) : all;

  if (globalOpts.json) {
    jsonResult(list);
    return;
  }
  if (globalOpts.quiet) {
    for (const j of list) process.stdout.write(j.name + '\n');
    return;
  }
  if (list.length === 0) {
    info(kw ? `没有匹配 "${keyword}" 的任务` : '还没有任务');
    return;
  }
  for (const j of list) process.stdout.write(`${statusText(j.color)}  ${j.name}\n`);
  info(`共 ${list.length} 个任务`);
}