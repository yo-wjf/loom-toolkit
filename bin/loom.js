#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv).catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(2);
});