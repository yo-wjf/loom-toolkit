import { requireAuth } from '../client.js';
import { info, jsonResult, out } from '../../../core/logger.js';
import { resolveJob, jobPathOf } from '../jobs.js';
import { snippet } from '../format.js';

function shortType(t) {
  const s = String(t || '');
  const i = s.lastIndexOf('.');
  return i >= 0 ? s.slice(i + 1) : s;
}

export async function paramsCommand(rawJob, cfg, globalOpts) {
  const client = requireAuth(cfg);
  const job = await resolveJob(client, rawJob, globalOpts);
  const defs = await client.getJobParams(jobPathOf(job));

  if (globalOpts.json) {
    jsonResult({
      ok: true,
      job,
      parameters: defs.map((d) => ({
        name: d.name,
        type: shortType(d.type),
        description: d.description || '',
        defaultValue: d.defaultParameterValue && d.defaultParameterValue.value !== undefined ? String(d.defaultParameterValue.value) : '',
        choices: Array.isArray(d.choices) ? d.choices : [],
      })),
    });
    return;
  }
  if (defs.length === 0) {
    info(`任务 [${job}] 没有定义构建参数`);
    return;
  }
  out(`任务 [${job}] 的构建参数:`);
  for (const d of defs) {
    let line = `  -p ${d.name}=<${shortType(d.type)}>`;
    const dv = d.defaultParameterValue && d.defaultParameterValue.value !== undefined ? String(d.defaultParameterValue.value) : '';
    if (dv !== '') line += `  默认: ${dv}`;
    out(line);
    if (Array.isArray(d.choices) && d.choices.length > 0) out(`      可选: ${d.choices.join(' | ')}`);
    if (d.description) out(`      说明: ${snippet(d.description, 120)}`);
  }
}