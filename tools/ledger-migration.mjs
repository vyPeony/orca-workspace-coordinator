#!/usr/bin/env node
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateLedgers } from '../dist/ledger-migration.mjs';

const inputOptions = ['--old', '--new', '--current'];
const files = ['PROJECT.md', 'REPOSITORIES.md'];
const distributionRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function parseArgs(args) {
  const options = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const [key, value] = [args[i], args[i + 1]];
    if ((!inputOptions.includes(key) && key !== '--output') || options.has(key)
        || !value?.trim() || value.startsWith('--')) return;
    options.set(key, value);
  }
  if (inputOptions.every((key) => options.has(key))) return options;
}

function within(root, target) {
  const rel = relative(root, target);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

function outputPath(value, inputs) {
  const absolute = resolve(value);
  const parent = realpathSync.native(dirname(absolute));
  const target = join(parent, basename(absolute));
  if (within(distributionRoot, absolute) || within(realpathSync.native(distributionRoot), target)) throw new Error();
  if (inputs.some((dir) => within(dir, target))) throw new Error();
  if (lstatSync(target, { throwIfNoEntry: false })) throw new Error();
  return target;
}

function readLedgers(dir) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return Object.fromEntries(files.map((name) => {
    const file = join(dir, name);
    if (!lstatSync(file).isFile()) throw new Error();
    return [name, decoder.decode(readFileSync(file))];
  }));
}

function writeCandidate(output, candidate) {
  mkdirSync(output, { mode: 0o700 });
  const created = [];
  try {
    for (const name of files) {
      const file = join(output, name);
      const fd = openSync(file, 'wx', 0o600);
      created.push(file);
      try {
        writeFileSync(fd, candidate[name], 'utf8');
      } finally {
        closeSync(fd);
      }
    }
  } catch (error) {
    // Do not remove any files we did not create.
    for (const file of created) {
      try { unlinkSync(file); } catch { /* best effort */ }
    }
    try { rmdirSync(output); } catch { /* best effort */ }
    throw error;
  }
}

function main(args) {
  const options = parseArgs(args);
  if (!options) {
    console.error('エラー: --old DIR --new DIR --current DIR [--output DIR]');
    return 2;
  }
  let stage = '入力を読み取れません';
  try {
    const inputs = inputOptions.map((key) => {
      const dir = realpathSync.native(options.get(key));
      if (!statSync(dir).isDirectory()) throw new Error();
      return dir;
    });
    const [old, next, current] = inputs.map(readLedgers);
    const result = migrateLedgers(old, next, current);
    if (result.status === 'conflict') {
      console.error(`競合: ${result.file}`);
      return 2;
    }
    stage = '出力先に新規作成できません';
    const output = options.has('--output') ? outputPath(options.get('--output'), inputs) : undefined;
    if (result.status === 'unchanged') {
      console.log('変更なし');
      return 0;
    }
    if (output) writeCandidate(output, result.candidate);
    console.log(output ? '出力済み' : '候補あり');
    for (const { file, name } of result.fields) console.log(`${file}: ${name}`);
    return output ? 0 : 1;
  } catch {
    // System errors can contain absolute paths or values from the inputs.
    console.error(`エラー: ${stage}`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
