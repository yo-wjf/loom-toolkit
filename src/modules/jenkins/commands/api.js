import { requireAuth } from '../client.js';
import { cliError, ExitCode, jsonResult } from '../../../core/logger.js';
import { snippet } from '../format.js';

export async function apiCommand(pathArg, cfg, globalOpts) {
  const client = requireAuth(cfg);
  let p = String(pathArg);
  const m = p.match(/^https?:\/\/[^/]+(\/.*)$/i);
  if (m) p = m[1];
  if (!p.startsWith('/')) p = '/' + p;

  const res = await client.request('GET', p);
  if (res.status === 404) throw cliError(`未找到: ${p} (HTTP 404)`, ExitCode.NotFound);
  if (res.status === 403) throw cliError(`没有权限: ${p} (HTTP 403)`, ExitCode.UserError);
  if (res.status < 200 || res.status >= 300) throw cliError(`请求失败 (HTTP ${res.status}): ${p} ${snippet(res.text)}`, ExitCode.SystemError);

  if (globalOpts.json) {
    try {
      jsonResult(JSON.parse(res.text));
    } catch {
      jsonResult({ ok: true, status: res.status, body: res.text });
    }
    return;
  }
  process.stdout.write(res.text.endsWith('\n') || res.text === '' ? res.text : res.text + '\n');
}