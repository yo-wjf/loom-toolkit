#!/usr/bin/env node
// 旧 gtw 命令兼容层：gtw <cmd> → loom ws <cmd>
//   gtw install <tool> → loom install <tool>；gtw upgrade → loom upgrade
import { main } from '../src/cli.js';

const args = process.argv.slice(2);
const first = args[0];
let mapped;

if (!first || first === '-h' || first === '--help' || first === '-V' || first === '--version') {
  mapped = args;
} else if (first === 'install' || first === 'upgrade') {
  mapped = args;
} else {
  mapped = ['ws', ...args];
}

if (process.stderr.isTTY && process.env.LOOM_NO_LEGACY_NOTICE !== '1' && !args.includes('--json')) {
  process.stderr.write('[loom] 提示: gtw 命令已并入 loom，等价命令: loom ' + mapped.join(' ') + '\n');
}

main(['node', 'gtw', ...mapped]).catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(2);
});