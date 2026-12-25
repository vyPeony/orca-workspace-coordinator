import { execFileSync } from 'node:child_process';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same, TextDecoder } from 'node:util';
import { isProjectId, isSafeCell, isSafeComponent } from '../dist/init.mjs';
import { applyEdit, checkTask, key, planAdditions, planEdits, readLedgers } from '../dist/repositories.mjs';

const realpath = realpathSync.native;
const distribution = realpath(fileURLToPath(new URL('../', import.meta.url)));
const filenames = ['PROJECT.md', 'REPOSITORIES.md'];
const journal = '.owc-repositories-pending';
const lastBulk = '.owc-repositories-last-bulk.json';
const ledgerLimit = 2n * 1024n * 1024n;
const backupLimit = 64n * 1024n * 1024n;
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

function safeFile(path, limit = ledgerLimit) {
  const item = stat(path);
  if (!item?.isFile() || item.isSymbolicLink() || item.nlink !== 1n) throw new Error('通常ファイルを確認できません。リンクは使用できません。');
  if (item.size > limit) throw new Error('確認対象が大きすぎます。');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (id(opened) !== id(item) || opened.nlink !== 1n || !opened.isFile()) throw changed();
    const text = utf8.decode(readFileSync(fd));
    const end = fstatSync(fd, { bigint: true });
    if (opened.mtimeNs !== end.mtimeNs || opened.ctimeNs !== end.ctimeNs || id(stat(path) ?? {}) !== id(item)) throw changed();
    return { text, identity: id(opened), mode: Number(opened.mode & 0o777n), mtime: opened.mtimeNs.toString() };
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

function catalog(root, project, current, creating = false) {
  try {
    const projects = join(root, 'Projects');
    if (creating && !stat(projects)) return [];
    if (creating) directory(projects);
    const products = readdirSync(projects).sort();
    const productKeys = products.map(key);
    if ((creating ? productKeys.includes(key(project)) : !products.includes(project)) ||
        new Set(productKeys).size !== products.length) throw changed();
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

const bulkPlans = new WeakMap();
const display = (line) => line.trim().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
  (char) => `\\u{${char.codePointAt(0).toString(16)}}`) || '（なし）';

function diffLines(edits) {
  return edits.flatMap(({before, after}, index) => [filenames[index],
    ...before.split(/\r?\n/).filter(Boolean).map((line) => `- ${display(line)}`),
    ...after.split(/\r?\n/).filter(Boolean).map((line) => `+ ${display(line)}`)]);
}

function publicPlan(kind, snapshot) {
  const result = Object.freeze({ changed: snapshot.edits.length > 0, lines: Object.freeze(diffLines(snapshot.edits)) });
  bulkPlans.set(result, { kind, snapshot });
  return result;
}

function privateRootPath(root, project) {
  if (typeof root !== 'string' || typeof project !== 'string' || !isProjectId(project)) throw new Error('非公開ルートと製品 ID を確認してください。');
  const canonical = localPath(root);
  disjoint(distribution, canonical);
  return canonical;
}

function productPlan(root, project, ownLock) {
  const canonical = privateRootPath(root, project);
  const inspected = inspectLedgers(canonical, project, ownLock);
  const existing = inspected.ledgers.entries.map((entry) => ({ ...gitRoot(entry.path, canonical), name: entry.name, ids: entry.ids }));
  const backup = join(inspected.destination, lastBulk);
  return { canonical, inspected, existing, previous: stat(backup) ? safeFile(backup, backupLimit) : undefined };
}

const exclusiveIds = (ids) => ids.filter((value, column) => value && column !== 2);

function safety(root, project, destination, checked, blocked, selections, creating = false) {
  for (const [index, entry] of checked.entries()) {
    if (!entry.standalone) throw new Error('独立した Git ルートのみ扱います。リンクされた Worktree や別置きの Git 管理領域は対象外です。');
    for (const other of checked.slice(0, index)) {
      distinct(entry, other);
      // Workspace IDs can be shared by multiple members in the same product.
      if (intersects(exclusiveIds(entry.ids), other.ids.filter(Boolean)) ||
          intersects(exclusiveIds(other.ids), entry.ids.filter(Boolean))) throw new Error('登録識別子が重複しています。');
    }
  }
  const otherProducts = catalog(root, project, checked, creating);
  const tasks = otherProducts.map(({ destination, checked }) => activeTasks(destination, blocked, checked.map(aliases)));
  if (!creating) tasks.unshift(activeTasks(destination, blocked, selections.map(aliases)));
  return { checked, otherProducts, tasks };
}

function bulkEntry(candidate, root) {
  const { path, name, repoId, selector, base } = candidate ?? {};
  if (typeof path !== 'string' || typeof name !== 'string' || !isSafeComponent(name) ||
      typeof repoId !== 'string' || !/^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(repoId) ||
      typeof selector !== 'string' || !/^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(selector) ||
      (base !== undefined && (typeof base !== 'string' || !isSafeCell(base)))) {
    throw new Error('一括追加の照合情報が不正です。');
  }
  const actual = gitRoot(localPath(path), root);
  return { ...actual, name, repoId, selector, base, ids: [repoId, '', '', selector] };
}

function matches(entry, candidate) {
  const base = entry.row.values[7];
  return entry.name === candidate.name && entry.ids[0] === candidate.repoId && entry.ids[3] === candidate.selector &&
    (candidate.base === undefined ? ['', '未確認', '`未確認`'].includes(base) : [candidate.base, `\`${candidate.base}\``].includes(base));
}

function newBulkLocation(root, destination) {
  const rootExists = Boolean(stat(root));
  const projects = dirname(destination);
  const chain = directory(rootExists ? root : dirname(root));
  const projectsChain = stat(projects) ? directory(projects) : undefined;
  if (stat(destination)) throw new Error('製品フォルダは既に存在します。上書き・統合はしません。');
  outsideGit(destination);
  return { rootExists, chain, projectsChain };
}

export function checkNewBulk({ root, project, repositories, documents }) {
  const canonical = privateRootPath(root, project);
  const destination = join(canonical, 'Projects', project);
  const location = newBulkLocation(canonical, destination);
  if (!Array.isArray(repositories) || !repositories.length || !Array.isArray(documents) ||
      documents.length !== filenames.length || Array.from(documents).some((text) =>
        typeof text !== 'string' || BigInt(Buffer.byteLength(text)) > ledgerLimit)) {
    throw new Error('選択した登録と生成した台帳を確認してください。');
  }
  const { entries } = readLedgers(...documents, { id: project, root: canonical, directory: destination });
  if (entries.length !== repositories.length) throw new Error('生成した台帳と照合情報が一致しません。');
  const selected = Array.from(repositories, (candidate, index) => {
    const checked = bulkEntry(candidate, canonical);
    const entry = entries[index];
    if (entry.path !== checked.path || !matches(entry, checked)) throw new Error('生成した台帳と照合情報が一致しません。');
    return { ...checked, ids: entry.ids };
  });
  const checks = safety(canonical, project, destination, selected, selected.flatMap(aliases), [], true);
  if (!same(newBulkLocation(canonical, destination), location)) throw changed();
  return { destination, location, documents: [...documents], ...checks };
}

function bulk({ root, project, repositories }, ownLock = false) {
  if (!Array.isArray(repositories) || repositories.length === 0) throw new Error('一括追加する登録を選んでください。');
  const { canonical, inspected, existing, previous } = productPlan(root, project, ownLock);
  const { destination, chain, documents, ledgers, scope } = inspected;
  const selected = Array.from(repositories, (candidate) => bulkEntry(candidate, canonical));
  const additions = selected.filter((candidate, index) => {
    for (const other of selected.slice(0, index)) {
      distinct(candidate, other);
      if (intersects(candidate.ids.filter(Boolean), other.ids.filter(Boolean))) throw new Error('選択内の登録識別子が重複しています。');
    }
    const matchIndex = existing.findIndex(({path}) => relative(path, candidate.path) === '');
    if (matchIndex < 0) return true;
    const checked = existing[matchIndex];
    if (!same(checked.chain, candidate.chain) || checked.gitIdentity !== candidate.gitIdentity ||
        !matches(ledgers.entries[matchIndex], candidate)) {
      throw new Error('既存行と照合情報が衝突しています。手編集は上書きしません。');
    }
    return false;
  });
  const checks = safety(canonical, project, destination, [...existing, ...additions], additions.flatMap(aliases), existing);
  const edits = additions.length ? planAdditions(ledgers, additions) : [];
  const after = documents.map(({text}, index) => edits.length ? applyEdit(text, edits[index]) : text);
  if (after.some((text) => BigInt(Buffer.byteLength(text)) > ledgerLimit)) throw new Error('更新後の台帳が大きすぎます。');
  readLedgers(...after, scope);
  return { destination, chain, documents, ...checks, selected, edits, after, previous };
}

export function planBulk(options) { return publicPlan('bulk', bulk(options)); }

function savePlanned(kind, planner, options, preview) {
  const plan = bulkPlans.get(preview);
  if (plan?.kind !== kind) throw changed();
  save(options, plan.snapshot, planner, kind);
}

export function saveBulk(options, preview) { savePlanned('bulk', bulk, options, preview); }

const fileState = ({identity, mode, mtime}) => ({identity, mode, mtime});

function restore({ root, project }, ownLock = false) {
  const { canonical, inspected, existing, previous } = productPlan(root, project, ownLock);
  const { destination, chain, documents, ledgers, scope } = inspected;
  const current = documents.map(({text}) => text);
  if (!previous) return { destination, chain, documents, checked: existing, edits: [], after: current };
  const invalidBackup = () => new Error('一括追加の控えを照合できません。手動確認が必要です。');
  let stored;
  try { stored = JSON.parse(previous.text); } catch { throw invalidBackup(); }
  const ledgerPair = (pair) => Array.isArray(pair) && pair.length === filenames.length &&
    pair.every((text) => typeof text === 'string' && BigInt(Buffer.byteLength(text)) <= ledgerLimit);
  if (stored?.version !== 1 || !ledgerPair(stored.before) || !ledgerPair(stored.after) || !Array.isArray(stored.files)) throw invalidBackup();
  if (!same(stored.after, current) || !same(stored.files, documents.map(fileState))) {
    throw new Error('一括追加後に台帳が変更されました。後からの編集は復旧で上書きしません。');
  }
  const original = readLedgers(...stored.before, scope);
  const added = ledgers.entries.slice(original.entries.length);
  if (!added.length) throw invalidBackup();
  const additions = added.map(({path, name, ids, row}) => ({ path, name, repoId: ids[0], selector: ids[3],
    base: row.values[7] === '未確認' ? undefined : row.values[7].slice(1, -1) }));
  const edits = planAdditions(original, additions);
  if (!same(stored.before.map((text, index) => applyEdit(text, edits[index])), current)) throw invalidBackup();
  const removed = existing.slice(original.entries.length);
  const checks = safety(canonical, project, destination, existing, removed.flatMap(aliases), existing);
  return { destination, chain, documents, ...checks, edits: edits.map(({before, after}) => ({before: after, after: before})),
    after: stored.before, previous };
}

export function planRestore(options) { return publicPlan('restore', restore(options)); }
export function saveRestore(options, preview) { savePlanned('restore', restore, options, preview); }

function writeNew(path, text, mode, preserveMode = false) {
  const fd = openSync(path, 'wx', mode);
  try {
    writeFileSync(fd, text);
    if (preserveMode && !windows) fchmodSync(fd, mode);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

function syncDirectory(path) {
  if (windows) return;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0));
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function save(options, initial, planner = plan, kind) {
  if (!same(planner(options), initial)) throw changed();
  if (kind && !initial.edits.length) return;
  const cwd = process.cwd();
  try { withLock(options, initial, planner, kind); } finally { process.chdir(cwd); }
}

function withLock(options, initial, planner, kind) {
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
  const nextBulk = join(journal, lastBulk);
  const stillLocked = () => {
    if (id(stat(journal) ?? {}) !== lock || id(stat(initial.destination) ?? {}) !== initial.chain.at(-1)[1]) throw changed();
  };
  try {
    stillLocked();
    if (!same(planner(options, true), initial)) throw changed();
    for (const [index, name] of filenames.entries()) {
      stillLocked();
      writeNew(backup(name), initial.documents[index].text, 0o600);
      writeNew(snapshot(name), initial.after[index], 0o600);
      writeNew(staged(name), initial.after[index], initial.documents[index].mode, Boolean(kind));
    }
    let appliedFiles;
    if (kind === 'bulk') {
      appliedFiles = filenames.map((name) => fileState(safeFile(staged(name))));
      const text = JSON.stringify({ version: 1, before: initial.documents.map(({text}) => text), after: initial.after, files: appliedFiles });
      if (BigInt(Buffer.byteLength(text)) > backupLimit) throw new Error('一括追加の控えが大きすぎます。');
      writeNew(nextBulk, text, 0o600);
    }
    writeNew(ready, '', 0o600);
    syncDirectory(journal);
    syncDirectory('.');
    if (!same(planner(options, true), initial)) throw changed();
    for (const [index, name] of filenames.entries()) {
      stillLocked();
      if (!same(safeFile(name), initial.documents[index])) throw changed();
      renameSync(staged(name), name);
    }
    const written = filenames.map((name) => safeFile(name));
    if (!same(written.map(({text}) => text), initial.after) ||
        (appliedFiles && !same(written.map(fileState), appliedFiles))) throw changed();
    syncDirectory('.');
    writeNew(verified, '', 0o600);
    syncDirectory(journal);
    if (kind) {
      stillLocked();
      const previous = stat(lastBulk) ? safeFile(lastBulk, backupLimit) : undefined;
      if (!same(previous, initial.previous)) throw changed();
      if (kind === 'bulk') renameSync(nextBulk, lastBulk);
      else unlinkSync(lastBulk);
      syncDirectory('.');
    }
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

const invoked = process.argv[1] && stat(resolve(process.argv[1])) &&
  relative(realpath(resolve(process.argv[1])), realpath(fileURLToPath(import.meta.url))) === '';
if (invoked) {
  try { await main(process.argv.slice(2)); } catch (error) {
    console.error(`保留: ${error.code ?? error.message}`);
    process.exitCode = 1;
  }
}
