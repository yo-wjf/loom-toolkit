import { configureLogger, getOptions, hasEmittedJsonResult, error, ExitCode } from './logger.js';

/** 读取 root + 子命令合并后的全局选项 */
export function getGlobalOptions(cmd) {
  const o = cmd.optsWithGlobals();
  return {
    json: Boolean(o.json),
    yes: Boolean(o.yes),
    quiet: Boolean(o.quiet),
    verbose: Boolean(o.verbose),
    dryRun: Boolean(o.dryRun),
    interactive: o.interactive !== false,
  };
}

/** 由 commander preAction 钩子调用：按全局选项配置 logger */
export function configureFromCommand(cmd) {
  configureLogger(getGlobalOptions(cmd));
}

/**
 * 统一错误处理：
 * - --json 时把 { ok:false, error } 打到 stdout
 * - 否则把 "错误: xxx" 打到 stderr
 * - 退出码取 err.exitCode（默认 SystemError=2）
 * 注意不用 process.exit()，避免 Node fetch/undici 收尾时触发 libuv 断言崩溃。
 */
export async function withErrorHandling(fn) {
  try {
    await fn();
  } catch (err) {
    const e = err;
    if (getOptions().json) {
      if (!hasEmittedJsonResult()) {
        process.stdout.write(JSON.stringify({ ok: false, error: e?.message ?? String(err) }, null, 2) + '\n');
      }
    } else {
      error(e?.message ?? String(err));
    }
    process.exitCode = e?.exitCode ?? ExitCode.SystemError;
  }
}