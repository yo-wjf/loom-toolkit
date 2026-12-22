import { cliError, ExitCode, info } from '../../core/logger.js';
import { sleep } from './format.js';

export async function waitQueueToBuild(client, queueId, timeoutSec) {
  const deadline = Date.now() + timeoutSec * 1000;
  let lastWhy = '';
  for (;;) {
    const q = await client.getQueueItem(queueId);
    if (q.cancelled) throw cliError(`队列项 #${queueId} 已被取消：${q.why || ''}`, ExitCode.UserError);
    if (q.executable && q.executable.number) return Number(q.executable.number);
    const why = String(q.why || '').replace(/\s+/g, ' ').trim();
    if (why && why !== lastWhy) {
      lastWhy = why;
      info(`排队中: ${why}`);
    }
    if (Date.now() > deadline) {
      throw cliError(`等待排队超时（${timeoutSec} 秒）：队列项 #${queueId} 仍未开始`, ExitCode.SystemError);
    }
    await sleep(2000);
  }
}

export async function waitBuildDone(client, jobPath, buildNo, jobLabel, timeoutSec) {
  const deadline = Date.now() + timeoutSec * 1000;
  for (;;) {
    const b = await client.getBuild(jobPath, buildNo);
    if (!b.building) return b;
    if (Date.now() > deadline) {
      throw cliError(
        `等待构建完成超时（${timeoutSec} 秒）：${jobLabel} #${buildNo} 仍在构建，可稍后运行  loom jk status ${jobLabel} ${buildNo}  查看`,
        ExitCode.SystemError
      );
    }
    await sleep(3000);
  }
}

/** 从 start=0 流式输出控制台日志，直到构建结束 */
export async function followConsole(client, jobPath, buildNo) {
  let pos = 0;
  let lastChar = '\n';
  for (;;) {
    const r = await client.getProgressiveText(jobPath, buildNo, pos);
    if (r.text) {
      process.stdout.write(r.text);
      lastChar = r.text[r.text.length - 1];
    }
    if (r.size !== null) pos = r.size;
    if (!r.more) {
      const b = await client.getBuild(jobPath, buildNo);
      if (!b.building) {
        const tail = await client.getProgressiveText(jobPath, buildNo, pos);
        if (tail.text) {
          process.stdout.write(tail.text);
          lastChar = tail.text[tail.text.length - 1];
        }
        if (lastChar !== '\n') process.stdout.write('\n');
        return b;
      }
    }
    await sleep(1000);
  }
}