import { requireAuth } from '../client.js';
import { info, jsonResult, out } from '../../../core/logger.js';

export async function queueCommand(cfg, globalOpts) {
  const client = requireAuth(cfg);
  const q = await client.getQueue();
  const items = (q.items || []).map((it) => ({
    id: it.id,
    job: (it.task && it.task.name) || '',
    why: it.why || '',
    blocked: Boolean(it.blocked),
    stuck: Boolean(it.stuck),
    buildableIn: it.buildableIn ?? 0,
  }));

  if (globalOpts.json) {
    jsonResult(items);
    return;
  }
  if (globalOpts.quiet) {
    for (const it of items) process.stdout.write(String(it.id) + '\n');
    return;
  }
  if (items.length === 0) {
    info('构建队列为空');
    return;
  }
  for (const it of items) out(`#${it.id}  ${it.job}  ${it.why}`);
}