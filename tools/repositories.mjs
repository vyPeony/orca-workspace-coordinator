import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { TextDecoder } from 'node:util';
import { isProjectId, isSafeCell, isSafeComponent } from '../dist/init.mjs';
import { applyEdit, checkTask, key, planEdits, readLedgers } from '../dist/repositories.mjs';

const realpath = realpathSync.native;
const distribution = realpath(fileURLToPath(new URL('../', import.meta.url)));
const filenames = ['PROJECT.md', 'REPOSITORIES.md'];
const journal = '.owc-repositories-pending';
const windows = process.platform === 'win32';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const changed = () => new Error('確認後に台帳、タスク票、またはパスが変わりました。');
const id = ({dev, ino}) => `${dev}:${ino}`;
const stat = (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false });

function localPath(path) {
  const { root } = parse(path);
  if (!isAbsolute(path) || !isSafeCell(path) || (windows && !/^[a-z]:[\\/]$/i.test(root)) ||
      !path.slice(root.length).split(windows ? /[\\/]/ : /\//).filter(Boolean).every(isSafeComponent)) {
    throw new Error('リンクや相対要素を含まないローカル絶対パスを指定してください。');
  }
  return resolve(path);
}

function directory(path) {
  const { root } = parse(path);
  const parts = relative(root, path).split(sep).filter(Boolean);
  const chain = [];
  let current = root;
  for (const part of [null, ...parts]) {
    if (part) current = join(current, part);
    const item = stat(current);
    if (!item?.isDirectory() || item.isSymbolicLink()) throw new Error('実ディレクトリを確認できません。リンクは使用できません。');
    chain.push([part ?? root, id(item)]);
  }
  // A platform-specific alias (e.g. a Windows short name) is not a ledger path.
  if (relative(realpath(path), path) !== '') throw new Error('実パスを指定してください。');
  return chain;
}

function safeFile(path) {
  const item = stat(path);
  if (!item?.isFile() || item.isSymbolicLink() || item.nlink !== 1n) throw new Error('通常ファイルを確認できません。リンクは使用できません。');
  if (item.size > 2n * 1024n * 1024n) throw new Error('確認対象が大きすぎます。');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (id(opened) !== id(item) || opened.nlink !== 1n || !opened.isFile()) throw changed();
    const text = utf8.decode(readFileSync(fd));
    const end = fstatSync(fd, { bigint: true });
    if (opened.mtimeNs !== end.mtimeNs || opened.ctimeNs !== end.ctimeNs || id(stat(path) ?? {}) !== id(item)) throw changed();
    return { text, identity: id(item), mode: Number(item.mode & 0o777n) };
  } finally { closeSync(fd); }
}

function contains(parent, child) {
  const from = relative(parent, child);
  return !isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`);
}
function disjoint(left, right) {
  if (contains(left, right) || contains(right, left)) throw new Error('実パスが重複または入れ子です。');
}

function outsideGit(path) {
  for (let current = path;; current = dirname(current)) {
    if (stat(join(current, '.git')) || (stat(join(current, 'HEAD')) &&
        (stat(join(current, 'objects')) || stat(join(current, 'commondir'))))) {
      throw new Error('Git 作業ツリーまたは管理領域の台帳は変更しません。');
    }
    if (dirname(current) === current) return;
  }
}

const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null', GIT_ALLOW_PROTOCOL: '',
  GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };

function git(path, ...args) {
  const executable = (process.env.PATH ?? '').split(delimiter).map((part) => windows ? part.replace(/^"(.*)"$/, '$1') : part)
    .filter(isAbsolute).map((part) => join(part, windows ? 'git.exe' : 'git')).find((file) => stat(file));
  if (!executable) throw new Error('Git が見つかりません。');
  try {
    return utf8.decode(execFileSync(executable, ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', path, ...args],
      { env: gitEnv, timeout: 3000, maxBuffer: 256 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })).replace(/\r?\n$/, '');
  } catch {
    throw new Error('Git 情報を照合できません。');
  }
}

function gitRoot(path, privateRoot) {
  disjoint(distribution, path);
  disjoint(privateRoot, path);
  const chain = directory(path);
  const dotGit = join(path, '.git');
  const marker = stat(dotGit);
  if (!marker || marker.isSymbolicLink() || !(marker.isDirectory() || marker.isFile())) throw new Error('リンクではない Git ルートを指定してください。');
  if (marker.isFile()) safeFile(dotGit);
  const root = git(path, 'rev-parse', '--show-toplevel');
  if (relative(localPath(root), path) !== '') throw new Error('Git ルートを指定してください。');
  const common = resolve(path, git(path, 'rev-parse', '--git-common-dir'));
  const gitDir = resolve(path, git(path, 'rev-parse', '--absolute-git-dir'));
  // .git is intentionally rejected by the public path validator, but required here.
  for (const location of [common, gitDir]) {
    disjoint(distribution, location);
    disjoint(privateRoot, location);
  }
  const commonIdentity = directory(common).at(-1)[1];
  const gitIdentity = directory(gitDir).at(-1)[1];
  return { path, name: basename(path), commonIdentity, gitIdentity, chain,
    standalone: marker.isDirectory() && id(marker) === gitIdentity && gitIdentity === commonIdentity };
}

function argumentsFor([action, ...args]) {
  if (!['add', 'move', 'remove'].includes(action)) throw new Error('操作を選んでください。--help を参照してください。');
  const options = new Map();
  while (args.length) {
    const flag = args.shift();
    if (options.has(flag) || !['--private-root', '--project', '--path', '--to', '--apply'].includes(flag)) throw new Error('不明または重複した引数です。');
    const value = flag === '--apply' ? true : args.shift();
    if (!value || (typeof value === 'string' && value.startsWith('--'))) throw new Error('引数の値がありません。');
    options.set(flag, value);
  }
  const root = options.get('--private-root');
  const project = options.get('--project');
  const input = options.get('--path');
  if (!root || !isProjectId(project ?? '') || !input) throw new Error('--private-root、--project、--path が必要です。');
  const to = options.get('--to');
  if ((action === 'move') !== Boolean(to)) throw new Error('--to は move の場合だけ必要です。');
  return { action, root: localPath(root), project, input: localPath(input), to: to && localPath(to), apply: options.has('--apply') };
}

function missingSource(path) {
  const parent = dirname(path);
  if (parent === path || stat(path)) throw new Error('移転元がまだ存在します。');
  let ancestor = parent;
  while (!stat(ancestor)) {
    if (dirname(ancestor) === ancestor) throw new Error('移転元のドライブを照合できません。');
    ancestor = dirname(ancestor);
  }
  return directory(ancestor);
}

function inspectLedgers(root, project, ownLock = false) {
  const destination = join(root, 'Projects', project);
  const chain = directory(destination);
  outsideGit(destination);
  if (!ownLock && stat(join(destination, journal))) throw new Error('未完了の更新があります。docs/repositories.md の復旧手順を確認してください。');
  const documents = filenames.map((name) => safeFile(join(destination, name)));
  const scope = { id: project, root, directory: destination };
  const ledgers = readLedgers(...documents.map(({text}) => text), scope);
  for (const {path} of ledgers.entries) {
    if (path !== localPath(path)) throw new Error('台帳のパスは正規の絶対パスである必要があります。');
  }
  return { destination, chain, documents, ledgers, scope };
}

function names(entry) { return [entry.name, basename(entry.path)]; }
function aliases(entry) { return [...names(entry), entry.path, ...(entry.ids ?? []).filter(Boolean)]; }
function intersects(left, right) { return left.some((value) => right.some((other) => key(value) === key(other))); }

function distinct(left, right) {
  disjoint(left.path, right.path);
  if (key(left.path) === key(right.path) || (left.commonIdentity && left.commonIdentity === right.commonIdentity)) {
    throw new Error('実パスまたは共通 Git 管理領域が重複しています。');
  }
  if (intersects(names(left), names(right))) throw new Error('メンバー名が重複しています。');
}

function catalog(root, project, current) {
  try {
    const projects = join(root, 'Projects');
    const products = readdirSync(projects).sort();
    if (!products.includes(project) || new Set(products.map(key)).size !== products.length) throw changed();
    return products.flatMap((other) => {
      if (other === project) return [];
      const path = join(projects, other);
      if (/^\.owc-init-[A-Za-z0-9]{6}$/.test(other) && stat(path)?.isDirectory()) return [];
      if (!isProjectId(other)) throw changed();
      const { destination, ledgers, chain, documents } = inspectLedgers(root, other);
      const checked = ledgers.entries.map((entry) => ({ ...gitRoot(entry.path, root), name: entry.name, ids: entry.ids }));
      for (const [index, entry] of checked.entries()) {
        if (!entry.standalone) throw changed();
        for (const otherEntry of checked.slice(0, index)) distinct(entry, otherEntry);
        for (const ours of current) {
          distinct(entry, ours);
          if (intersects(entry.ids.filter(Boolean), (ours.ids ?? []).filter(Boolean))) throw changed();
        }
      }
      return [{ destination, chain, documents, checked }];
    });
  } catch {
    throw new Error('他製品の台帳との重複があるか、照合できません。');
  }
}

function activeTasks(destination, blocked, selections) {
  const tasks = join(destination, 'Tasks');
  const active = join(tasks, 'active');
  let chain;
  let files;
  try {
    if (!stat(tasks)) return;
    directory(tasks);
    if (!stat(active)) return;
    chain = directory(active);
    files = readdirSync(active).sort().map((name) => {
      if (!isSafeComponent(name) || !/\.md$/i.test(name)) throw changed();
      return { name, ...safeFile(join(active, name)) };
    });
  } catch { throw new Error('進行中のタスク票を安全に読み取れず、対象を判定できません。'); }
  for (const { name, text } of files) checkTask(text, name, blocked, selections);
  return { chain, files };
}

function plan({ action, root, project, input, to }, ownLock = false) {
  disjoint(distribution, root);
  const { destination, chain, documents, ledgers, scope } = inspectLedgers(root, project, ownLock);
  const selected = ledgers.entries.find(({path}) => path === input);
  if (action !== 'add' && !selected) throw new Error('台帳内に指定パスがありません。');
  let source;
  if (action === 'move') {
    disjoint(root, input);
    disjoint(distribution, input);
    disjoint(input, to);
    source = missingSource(input);
  }
  const existing = ledgers.entries.filter((entry) => !(action === 'move' && entry === selected))
    .map((entry) => ({ ...gitRoot(entry.path, root), name: entry.name, ids: entry.ids }));
  if (action === 'move') for (const entry of existing) distinct(selected, entry);
  const candidate = action === 'remove' ? undefined : gitRoot(to ?? input, root);
  const checked = candidate ? [...existing, candidate] : existing;
  for (const [index, repository] of checked.entries()) {
    for (const other of checked.slice(0, index)) distinct(other, repository);
  }
  if (checked.some(({standalone}) => !standalone)) throw new Error('独立した Git ルートのみ扱います。リンクされた Worktree や別置きの Git 管理領域は対象外です。');
  const otherProducts = catalog(root, project, action === 'move' ? [...checked, selected] : checked);
  const blocked = [selected, candidate].filter(Boolean).flatMap(aliases);
  const tasks = [activeTasks(destination, blocked, ledgers.entries.map(aliases)),
    ...otherProducts.map(({ destination, checked }) => activeTasks(destination, blocked, checked.map(aliases)))];
  const operation = action === 'add' ? { kind: 'add', repository: { ...candidate, base: undefined } }
    : { kind: action, path: input, to };
  const edits = planEdits(ledgers, operation);
  const after = documents.map(({text}, index) => applyEdit(text, edits[index]));
  readLedgers(...after, scope);
  return { destination, chain, documents, checked, source, otherProducts, tasks, edits, after };
}

function writeNew(path, text, mode) {
  const fd = openSync(path, 'wx', mode);
  try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
}

function syncDirectory(path) {
  if (windows) return;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0));
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function save(options, initial) {
  if (JSON.stringify(plan(options)) !== JSON.stringify(initial)) throw changed();
  for (const [part, expected] of initial.chain) {
    if (id(stat(part) ?? {}) !== expected) throw changed();
    process.chdir(part);
    if (id(stat('.') ?? {}) !== expected) throw changed();
  }
  mkdirSync(journal, { mode: 0o700 });
  const lock = id(stat(journal));
  const snapshot = (name) => join(journal, `${name}.after`);
  const backup = (name) => join(journal, `${name}.before`);
  const staged = (name) => join(journal, `${name}.next`);
  const ready = join(journal, 'READY');
  const verified = join(journal, 'VERIFIED');
  const stillLocked = () => {
    if (id(stat(journal) ?? {}) !== lock || id(stat(initial.destination) ?? {}) !== initial.chain.at(-1)[1]) throw changed();
  };
  try {
    stillLocked();
    for (const [index, name] of filenames.entries()) {
      stillLocked();
      writeNew(backup(name), initial.documents[index].text, 0o600);
      writeNew(snapshot(name), initial.after[index], 0o600);
      writeNew(staged(name), initial.after[index], initial.documents[index].mode);
    }
    writeNew(ready, '', 0o600);
    syncDirectory(journal);
    syncDirectory('.');
    if (JSON.stringify(plan(options, true)) !== JSON.stringify(initial)) throw changed();
    for (const [index, name] of filenames.entries()) {
      stillLocked();
      if (JSON.stringify(safeFile(name)) !== JSON.stringify(initial.documents[index])) throw changed();
      renameSync(staged(name), name);
    }
    if (!filenames.every((name, index) => safeFile(name).text === initial.after[index])) throw changed();
    syncDirectory('.');
    writeNew(verified, '', 0o600);
    syncDirectory(journal);
    for (const name of filenames) {
      stillLocked();
      unlinkSync(backup(name));
      unlinkSync(snapshot(name));
    }
    unlinkSync(ready);
    unlinkSync(verified);
    rmdirSync(journal);
  } catch (error) {
    if (id(stat(journal) ?? {}) === lock) {
      // 台帳の置換前。空のロックだけなら解除し、部分的な控えは残す。
      try { rmdirSync(journal); } catch { /* 手動確認を優先する。 */ }
    }
    if (stat(journal)) throw new Error('更新を中断しました。.owc-repositories-pending を残しました。docs/repositories.md の復旧手順を確認してください。');
    throw error;
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log('使い方: node tools/repositories.mjs add|move|remove --private-root <絶対パス> --project <製品 ID> --path <Git ルート> [--to <移転先>] [--apply]');
    console.log('既定はプレビューのみ。--apply を付けてプレビュー後に yes と入力した場合だけ、照合し直して保存します。');
    return;
  }
  const options = argumentsFor(args);
  const initial = plan(options);
  console.log(`プレビュー: ${initial.destination}`);
  for (const [index, name] of filenames.entries()) {
    const { before, after } = initial.edits[index];
    const display = (line) => line.trim().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
      (char) => `\\u{${char.codePointAt(0).toString(16)}}`) || '（なし）';
    console.log(`\n${name}\n  変更前: ${display(before)}\n  変更後: ${display(after)}`);
  }
  if (options.action === 'move') console.log('このツールは移転前後の同一性を証明しません。移転先が同じリポジトリであることを別途確認してください。');
  if (!options.apply) { console.log('プレビューのみ。書き込みませんでした。'); return; }
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    console.log('台帳2枚を更新する場合だけ yes と入力してください:');
    const { value } = await rl[Symbol.asyncIterator]().next();
    if (value !== 'yes') { console.log('中止しました。書き込みませんでした。'); return; }
  } finally { rl.close(); }
  save(options, initial);
  console.log('台帳2枚を更新しました。');
}

try { await main(process.argv.slice(2)); } catch (error) {
  console.error(`保留: ${error.code ?? error.message}`);
  process.exitCode = 1;
}
