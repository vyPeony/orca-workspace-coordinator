import { randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import process from 'node:process';
import { appendReceipt, parseReceipt, readTicket } from '../dist/receipt.mjs';

const usage = '使い方: node tools/receipt.mjs <Tasks/active または Tasks/completed 直下の .md> [--append]（追記は active のみ）';

function target(input, append) {
  const path = resolve(input);
  const parent = dirname(path);
  const state = basename(parent);
  if (basename(dirname(parent)) !== 'Tasks' || !/^[^:]+\.md$/u.test(basename(path)) ||
      (state !== 'active' && (append || state !== 'completed'))) throw new Error(usage);
  if (relative(realpathSync.native(parent), parent)) throw new Error('リンク経由の保管先は使用できません。');
  return { path, state };
}

function snapshot(path) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile()) throw new Error('リンクではない既存の通常ファイルを指定してください。');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || stat.dev !== opened.dev || stat.ino !== opened.ino) {
      throw new Error('読み取り中に票が変わりました。');
    }
    return { bytes: readFileSync(fd), stat: opened };
  } finally {
    closeSync(fd);
  }
}

function decode(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('UTF-8 の票を指定してください。');
  }
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function writeReceipt(path, receipt) {
  const folder = dirname(path);
  const parent = lstatSync(folder, { bigint: true });
  if (!parent.isDirectory() || relative(realpathSync.native(folder), folder)) throw new Error('保管先が変わりました。');
  // 相対操作を同じディレクトリに固定する。
  process.chdir(folder);
  if (!sameFile(parent, lstatSync('.', { bigint: true }))) throw new Error('保管先が変わりました。');
  const name = basename(path);
  const lock = `${name}.receipt.lock`;
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('完了記録を別の処理が更新中です。ロックを確認して再試行してください。');
    throw error;
  }
  let temp;
  try {
    const before = snapshot(name);
    const text = decode(before.bytes);
    const next = appendReceipt(text, receipt);
    if (next === text) return '同じ完了記録は記録済みです。';
    const bytes = Buffer.from(next, 'utf8');
    const candidate = `.receipt-${randomUUID()}.tmp`;
    const fd = openSync(candidate, 'wx', 0o600);
    temp = candidate;
    try {
      writeFileSync(fd, bytes);
      if (process.platform !== 'win32') fchmodSync(fd, Number(before.stat.mode & 0o777n));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const current = snapshot(name);
    if (!sameFile(parent, lstatSync(folder, { bigint: true })) || !sameFile(before.stat, current.stat) ||
        before.stat.mtimeNs !== current.stat.mtimeNs || before.stat.ctimeNs !== current.stat.ctimeNs ||
        !before.bytes.equals(current.bytes)) throw new Error('保存前に票が変わりました。確認して再試行してください。');
    renameSync(temp, name);
    temp = undefined;
    if (!snapshot(path).bytes.equals(bytes)) throw new Error('追記後の読み返しに失敗しました。票を確認してください。');
    return '完了記録を追記しました。状態と保管先は変更していません。';
  } finally {
    try {
      if (temp) unlinkSync(temp);
    } finally {
      rmdirSync(lock);
    }
  }
}

function main([input, flag, ...rest]) {
  if (input === '--help' && flag === undefined) return process.stdout.write(`${usage}\n既定は読み取り専用です。--append は標準入力の JSON 1件を使います。\n必須欄: runId, taskId, dispatchId, messageId, report, acceptance, evidence, next\n受入は Coordinator が条件ごとに確認し、acceptance に記入してください。\n`);
  if (!input || input.startsWith('--') || (flag !== undefined && flag !== '--append') || rest.length) throw new Error(usage);
  const { path, state } = target(input, flag === '--append');
  if (flag === '--append') return console.log(writeReceipt(path, parseReceipt(decode(readFileSync(0)))));
  process.stdout.write(readTicket(decode(snapshot(path).bytes), state));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`完了記録を処理できません: ${error.code ? 'ファイル操作に失敗しました。' : error.message}`);
  process.exitCode = 1;
}