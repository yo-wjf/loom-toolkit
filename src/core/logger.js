import chalk from 'chalk';

export const ExitCode = {
  Success: 0,
  UserError: 1,
  SystemError: 2,
  NotFound: 3,
};

let opts = { json: false, yes: false, quiet: false, verbose: false, dryRun: false };
let jsonResultEmitted = false;

export function configureLogger(o) {
  opts = o;
  jsonResultEmitted = false;
}

export function getOptions() {
  return opts;
}

export function info(msg) {
  if (opts.json || opts.quiet) return;
  process.stderr.write(msg + '\n');
}

export function success(msg) {
  if (opts.json || opts.quiet) return;
  process.stderr.write(chalk.green('✓ ') + msg + '\n');
}

export function warn(msg) {
  if (opts.json) return;
  process.stderr.write(chalk.yellow('⚠ ') + msg + '\n');
}

export function error(msg) {
  if (opts.json) return;
  process.stderr.write(chalk.red('错误: ') + msg + '\n');
}

export function debug(msg) {
  if (!opts.verbose || opts.json) return;
  process.stderr.write(chalk.gray('[debug] ' + msg) + '\n');
}

export function dryRunNotice(msg) {
  if (opts.json) return;
  process.stderr.write(chalk.cyan('[dry-run] ') + msg + '\n');
}

/** 普通数据行（stdout）；--json 时不输出，--quiet 时由调用方决定是否输出关键值 */
export function out(line = '') {
  if (opts.json) return;
  process.stdout.write(line + '\n');
}

export function quietResult(value) {
  if (opts.json) return;
  process.stdout.write(String(value) + '\n');
}

export function jsonResult(payload) {
  if (!opts.json) return;
  process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  jsonResultEmitted = true;
}

export function hasEmittedJsonResult() {
  return jsonResultEmitted;
}

export function cliError(message, exitCode = ExitCode.UserError, details) {
  const err = new Error(message);
  err.exitCode = exitCode;
  err.details = details;
  return err;
}