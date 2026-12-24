import { readFileSync } from 'node:fs';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { checkSetup } from '../dist/setup-check.mjs';

const [code, output] = checkSetup(process.argv.slice(2), () =>
  new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(0)));
if (output) process.stdout.write(`${output}\n`);
process.exitCode = code;
