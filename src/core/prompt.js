import prompts from 'prompts';
import { cliError, ExitCode } from './logger.js';

/** prompts 被 Ctrl+C / Esc 取消时会返回空对象 */
export async function ask(options) {
  const res = await prompts(options, {
    onCancel: () => {
      throw cliError('已取消', ExitCode.UserError);
    },
  });
  if (res === undefined || res[options.name] === undefined) {
    throw cliError('已取消', ExitCode.UserError);
  }
  return res[options.name];
}

export function askText(message, initial, validate) {
  return ask({ type: 'text', name: 'value', message, initial, validate });
}

export function askPassword(message) {
  return ask({ type: 'password', name: 'value', message });
}

export function askConfirm(message, initial = false) {
  return ask({ type: 'confirm', name: 'value', message, initial });
}

export function askSelect(message, choices) {
  return ask({
    type: 'select',
    name: 'value',
    message,
    choices: choices.map((c) => (typeof c === 'string' ? { title: c, value: c } : c)),
  });
}