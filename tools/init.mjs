import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import runtime from './runtime.cjs';
import { findGit, gitMinimum, isolatedGitEnv, requireGit } from './git-prerequisite.mjs';
import { readCatalogIds } from '../dist/catalog.mjs';
import { fillProject, fillRepositories, isModelId, isProjectId, isSafeCell, isSafeComponent } from '../dist/init.mjs';
import { acquireDistributionLock } from './distribution-lock.mjs';

const realpath = realpathSync.native;
const distribution = realpath(fileURLToPath(new URL('../', import.meta.url)));
const filenames = ['PROJECT.md', 'REPOSITORIES.md'];
const offlineResume = '再開するには Setup.cmd を開き直して 1（オフライン手入力）を選ぶか、node tools/init.mjs を実行してください。';
const gitEnv = {
  ...isolatedGitEnv(), GIT_ALLOW_PROTOCOL: '',
};

const gitFlags = ['--no-optional-locks', '-c', 'core.fsmonitor=false'];
let gitExecutable;

function git(path, ...args) {
  return runGit(path, args);
}

function runGit(path, args, missingStatus) {
  try {
    return execFileSync(gitExecutable, [...gitFlags, '-C', path, ...args], {
      env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\r?\n$/, '');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Git が見つかりません。');
    if (missingStatus !== undefined && error.status !== missingStatus) {
      throw new Error('Git のベースブランチを確認できません。');
    }
    return undefined;
  }
}

function gitRoot(path) {
  const root = git(path, 'rev-parse', '--show-toplevel');
  return root === undefined ? undefined : realpath(root);
}

function baseBranch(path) {
  const prefix = 'refs/remotes/origin/';
  const ref = runGit(path, ['symbolic-ref', '--quiet', `${prefix}HEAD`], 1);
  if (!ref?.startsWith(prefix) || ref === `${prefix}HEAD`) return undefined;
  const name = ref.slice(prefix.length);
  if (isSafeCell(name) && runGit(path, ['show-ref', '--verify', '--quiet', '--', ref], 1) !== undefined) return name;
  return undefined;
}

function checkPath(path) {
  if (!isAbsolute(path)) throw new Error('絶対パスを入力してください。');
  const { root } = parse(path);
  const separators = process.platform === 'win32' ? /[\\/]/ : /\//;
  if (!isSafeCell(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]$/i.test(root)) ||
      !path.slice(root.length).split(separators).filter(Boolean).every(isSafeComponent)) {
    throw new Error('パスに使用できない要素があります。ローカルの絶対パスを指定してください。');
  }
}

function directory(path) {
  checkPath(path);
  const canonical = realpath(path);
  checkPath(canonical);
  if (!lstatSync(canonical).isDirectory()) throw new Error('ディレクトリを指定してください。');
  return canonical;
}

function unquotePath(value) {
  return value.length > 1 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
}

function entry(path) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function contains(parent, path) {
  const from = relative(parent, path);
  return !isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`);
}

function disjoint(left, right) {
  if (contains(left, right) || contains(right, left)) {
    throw new Error('配布物・非公開領域・リポジトリのパスは重複または入れ子にできません。');
  }
}

function directoryIdentity(stats, message = '保存先とその親には、リンクではない実ディレクトリを指定してください。') {
  if (!stats?.isDirectory() || stats.isSymbolicLink()) {
    throw new Error(message);
  }
  const { dev, ino } = stats;
  return `${dev}:${ino}`;
}

function readRepository(input, independent = false) {
  const ownGit = independent && join(input, '.git');
  const identitiesBefore = independent && independentIdentities(input, ownGit);
  if (independent && !identitiesBefore) return undefined;
  const path = directory(unquotePath(input));
  if (gitRoot(path) !== path) {
    if (independent) return undefined;
    throw new Error('Git 作業ツリーのルートを指定してください。');
  }
  const commonDir = git(path, 'rev-parse', '--git-common-dir');
  const adminDir = git(path, 'rev-parse', '--absolute-git-dir');
  const message = 'Git 管理ディレクトリを確認できません。';
  if (!commonDir || !adminDir) throw new Error(message);
  const gitDir = realpath(resolve(path, commonDir));
  const worktreeDir = realpath(adminDir);
  const identities = [path, gitDir, worktreeDir].map((dir) => directoryIdentity(entry(dir), message));
  if (independent && (path !== input || gitDir !== ownGit || worktreeDir !== ownGit ||
      identities[0] !== identitiesBefore[0] || identities[1] !== identitiesBefore[1])) return undefined;
  const base = baseBranch(path);
  if (independent && !sameSnapshot(independentIdentities(input, ownGit), identitiesBefore)) return undefined;
  return { path, gitDir, worktreeDir, identities, name: basename(path), base };
}

const sameSnapshot = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function independentIdentities(path, ownGit) {
  const worktree = entry(path);
  if (!worktree?.isDirectory() || worktree.isSymbolicLink() || realpath(path) !== path) return undefined;
  const admin = entry(ownGit);
  if (!admin?.isDirectory() || admin.isSymbolicLink() || realpath(ownGit) !== ownGit || entry(join(ownGit, 'commondir'))) return undefined;
  return [directoryIdentity(worktree), directoryIdentity(admin)];
}

function revalidateRepositories(repositories, independent = false) {
  for (const { input, snapshot } of repositories) {
    try {
      if (sameSnapshot(readRepository(input, independent), snapshot)) continue;
    } catch {
      // A resolution or read failure is treated the same as a changed snapshot.
    }
    throw new Error('確認中に Git の対象またはベースブランチが変わったか、再確認できなかったため中止しました。初期化を再実行し、プレビューを確認してください。');
  }
}

function privateLocation(input) {
  checkPath(input);
  const path = resolve(input);
  const { root } = parse(path);
  const parts = relative(root, path).split(sep).filter(Boolean);
  let current = root;
  const identities = [directoryIdentity(entry(root))];
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = entry(current);
    if (!stat && index === parts.length - 1) {
      const canonical = join(realpath(dirname(path)), part);
      checkPath(canonical);
      return { path, canonical, identities, exists: false };
    }
    identities.push(directoryIdentity(stat));
  }
  const canonical = realpath(path);
  checkPath(canonical);
  return { path, canonical, identities, exists: true };
}

function outsideGit(path) {
  // Git discovery can stop at ownership or filesystem boundaries, and fails inside some metadata subdirectories.
  for (let current = path;; current = dirname(current)) {
    if (entry(join(current, '.git')) || (entry(join(current, 'HEAD')) &&
        (entry(join(current, 'objects')) || entry(join(current, 'commondir'))))) {
      throw new Error('Git 作業ツリーまたは Git 管理領域には台帳を作成できません。');
    }
    if (dirname(current) === current) return;
  }
}

function requireNewDestination(path, destination = path) {
  if (entry(path)) {
    throw new Error(`製品フォルダは既に存在します: ${destination}。上書き・統合はしません。既存の台帳を使うか、別の製品 ID を指定してください。`);
  }
}

function planDestination(privateInput, id, repositories) {
  const location = privateLocation(privateInput);
  const { canonical: privateRoot } = location;
  disjoint(privateRoot, distribution);
  for (const { path, gitDir, worktreeDir } of repositories) {
    disjoint(privateRoot, path);
    disjoint(privateRoot, gitDir);
    disjoint(privateRoot, worktreeDir);
  }

  const projects = join(privateRoot, 'Projects');
  const projectsEntry = entry(projects);
  const projectsIdentity = projectsEntry && directoryIdentity(projectsEntry);
  outsideGit(projects);
  const destination = join(projects, id);
  requireNewDestination(destination);
  return { privateRoot, destination, location, projectsIdentity };
}

function bulkDestination(privateInput, id) {
  const location = privateLocation(privateInput);
  const root = location.canonical;
  disjoint(root, distribution);
  const projects = join(root, 'Projects');
  const projectsEntry = entry(projects);
  const projectsIdentity = projectsEntry && directoryIdentity(projectsEntry);
  const destination = join(projects, id);
  const product = projectsEntry && entry(destination);
  const productIdentity = product && directoryIdentity(product);
  outsideGit(destination);
  return { location, projectsIdentity, productIdentity };
}

function discoverRepositories(parent, privateRoot) {
  if (!parent.exists) throw new Error('既存の親フォルダを指定してください。');
  disjoint(parent.canonical, privateRoot);
  disjoint(parent.canonical, distribution);
  outsideGit(parent.canonical);
  const candidates = [];
  const names = new Set();
  const identities = new Set();
  for (const name of readdirSync(parent.canonical).sort()) {
    if (!isSafeComponent(name)) continue;
    const input = join(parent.canonical, name);
    const snapshot = readRepository(input, true);
    if (!snapshot) continue;
    const key = name.normalize('NFKC').toLowerCase();
    if (names.has(key) || snapshot.identities.some((identity) => identities.has(identity))) {
      throw new Error('親フォルダ直下に名前または実体を一意に区別できない Git ルートがあるため中止しました。');
    }
    names.add(key);
    for (const identity of snapshot.identities) identities.add(identity);
    candidates.push({ ...snapshot, input, snapshot });
  }
  if (!sameSnapshot(privateLocation(parent.path), parent)) throw new Error('検出中に親フォルダが変わったため中止しました。');
  return candidates;
}

function selectRepositories(candidates, answer) {
  if (answer === 'all') return candidates;
  if (!/^[1-9]\d*(?:(?: +| *, *)[1-9]\d*)*$/.test(answer)) {
    throw new Error('all または一覧にある番号を半角数字で入力してください。');
  }
  const indexes = answer.match(/\d+/g).map(Number);
  const selected = new Set(indexes);
  if (selected.size !== indexes.length || indexes.some((index) => !Number.isSafeInteger(index) || index > candidates.length)) {
    throw new Error('一覧にある番号を重複なく半角数字で入力してください。');
  }
  return candidates.filter((_, i) => selected.has(i + 1));
}

function cancel() {
  console.log('中止しました。書き込みませんでした。');
}

async function confirmBulk(ask) {
  return await ask('保存先は本人専用で、共有・同期されないローカルフォルダですか？ 確認でき、表示された内容で保存する場合だけ yes と入力してください:') === 'yes';
}

async function applyExistingPlan(options, ask, checkDestination, revalidateSelection) {
  const { planBulk, saveBulk, planRestore, saveRestore } = await import('./repositories.mjs');
  const restoring = !options.repositories;
  checkDestination();
  const plan = restoring ? planRestore(options) : planBulk(options);
  console.log(`プレビュー: ${join(options.root, 'Projects', options.project)}`);
  for (const line of plan.lines) console.log(line);
  if (!plan.changed) {
    console.log('変更はありません。書き込みませんでした。');
    return;
  }
  if (!await confirmBulk(ask)) return cancel();
  revalidateSelection?.();
  checkDestination();
  // The storage layer checks the reviewed plan again against current ledger and task files.
  if (restoring) saveRestore(options, plan);
  else saveBulk(options, plan);
  console.log(restoring ? '直近の一括追加を復旧しました。' : '選択したリポジトリの追加を保存しました。');
}

const linuxPython = '/usr/bin/python3';
const publicationUnavailable = () => new Error('安全に上書きせずに公開できません。Linux では /usr/bin/python3 と renameat2(RENAME_NOREPLACE) に対応した環境が必要です。');

function publishDirectory(pending, id, destination) {
  try {
    if (process.platform === 'win32') {
      // Windows/libuv uses MoveFileExW, which cannot replace an existing directory.
      renameSync(pending, id);
    } else {
      // GNU mv --no-clobber can fall back to a check and plain rename when
      // RENAME_NOREPLACE is unsupported. Call renameat2 directly with no fallback.
      execFileSync(linuxPython, ['-I', '-S', '-c', `
import ctypes, os, sys
rename = ctypes.CDLL(None).renameat2
rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
AT_FDCWD, RENAME_NOREPLACE = -100, 1
sys.exit(rename(AT_FDCWD, os.fsencode(sys.argv[1]), AT_FDCWD, os.fsencode(sys.argv[2]), RENAME_NOREPLACE) != 0)
`, pending, id], { shell: false, env: {}, stdio: 'ignore' });
    }
  } catch (error) {
    requireNewDestination(id, destination);
    throw process.platform === 'linux' ? publicationUnavailable() : error;
  }
  if (entry(pending)) {
    requireNewDestination(id, destination);
    throw publicationUnavailable();
  }
}

function writeDocuments({ destination, location, projectsIdentity }, id, documents) {
  if (process.platform === 'linux') {
    try { accessSync(linuxPython, constants.X_OK); } catch { throw publicationUnavailable(); }
  } else if (process.platform !== 'win32') {
    throw publicationUnavailable();
  }
  const changed = () => new Error('確認中に保存先が変わったため中止しました。');
  function enter(name, expected) {
    if (directoryIdentity(entry(name)) !== expected) throw changed();
    process.chdir(name);
    if (directoryIdentity(entry('.')) !== expected) throw changed();
  }

  function createAndEnter(name) {
    mkdirSync(name, { mode: 0o700 });
    const identity = directoryIdentity(entry(name));
    enter(name, identity);
    return identity;
  }

  // Walk the checked directories before using single-component relative writes,
  // so an ancestor's name is not resolved again after entering it.
  const { root } = parse(location.path);
  const parts = relative(root, location.path).split(sep).filter(Boolean);
  const identities = [...location.identities];
  enter(root, identities[0]);
  for (const [index, part] of parts.entries()) {
    const expected = identities[index + 1];
    if (expected) enter(part, expected);
    else identities.push(createAndEnter(part));
  }
  if (projectsIdentity) enter('Projects', projectsIdentity);
  else projectsIdentity = createAndEnter('Projects');
  identities.push(projectsIdentity);

  // A dot-prefixed name cannot be a product ID. Leave interrupted attempts alone.
  const pending = mkdtempSync('.owc-init-');
  const pendingIdentity = directoryIdentity(entry(pending));
  enter(pending, pendingIdentity);
  for (const [index, name] of filenames.entries()) {
    writeFileSync(name, documents[index], { flag: 'wx', mode: 0o600 });
  }
  enter('..', projectsIdentity);
  const current = privateLocation(join(location.path, 'Projects'));
  if (!current.exists || current.identities.length !== identities.length ||
      current.identities.some((identity, index) => identity !== identities[index]) ||
      directoryIdentity(entry(pending)) !== pendingIdentity) throw changed();
  requireNewDestination(id, destination);
  publishDirectory(pending, id, destination);
}

function executableHeader(path) {
  if (!lstatSync(path).isFile()) return Buffer.alloc(0);
  accessSync(path, constants.X_OK);
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(4);
    return header.subarray(0, readSync(fd, header));
  } finally {
    closeSync(fd);
  }
}

const elfMagic = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const shebangMagic = Buffer.from('#!');

function explicitOrcaExecutable(path) {
  if (process.platform !== 'linux') throw new Error('--orca-cli は Linux 専用です。Windows では PATH 上の orca.exe を使用します。');
  try {
    checkPath(path);
    const candidate = realpath(path);
    const cwd = realpath('.');
    if (basename(path) === 'orca-ide' && basename(candidate) === 'orca-ide' &&
        realpath(dirname(path)) !== cwd && dirname(candidate) !== cwd) {
      const header = executableHeader(candidate);
      // An explicitly trusted launcher may use an OS shebang; never invoke a shell ourselves.
      if (header.equals(elfMagic) || header.subarray(0, 2).equals(shebangMagic)) return candidate;
    }
  } catch {
    // Do not display filesystem errors or the supplied path.
  }
  throw new Error('--orca-cli にはカレントディレクトリ以外にある、信頼できる実行可能な orca-ide の絶対パスを指定してください。');
}

function orcaExecutable() {
  const windows = process.platform === 'win32';
  if (!windows && process.platform !== 'linux') throw new Error('--orca は Windows または Linux で使用してください。--orca を外して再実行できます。');
  const name = windows ? 'orca.exe' : 'orca-ide';
  const magic = windows ? Buffer.from('MZ') : elfMagic;
  const cwd = realpath('.');
  for (const raw of (process.env.PATH ?? '').split(delimiter)) {
    const dir = unquotePath(raw);
    // Trust the user's explicit PATH, but never implicit cwd lookup or shell wrappers.
    if (!isAbsolute(dir) || (windows && !/^[a-z]:[\\/]/i.test(dir))) continue;
    try {
      const candidate = realpath(join(dir, name));
      if (!relative(cwd, realpath(dir))) continue;
      if (executableHeader(candidate).subarray(0, magic.length).equals(magic)) return candidate;
    } catch {
      // Ignore missing/unusable PATH entries without revealing their names.
    }
  }
  const explicit = windows ? '' : '公式ランチャーのスクリプトは --orca-cli で明示してください。';
  throw new Error(`信頼できる PATH に実行可能な ${name} を指定してください。シェルのラッパーは自動選択しません。${explicit}--orca を外して再実行できます。`);
}

function orcaExecutableIdentity(path) {
  const stats = entry(path);
  if (!stats?.isFile() || realpath(path) !== path) throw new Error('Orca の実行ファイルを確認できません。');
  return `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
}

function orcaJson({ path, identity }, args) {
  if (orcaExecutableIdentity(path) !== identity) throw new Error('Orca の実行ファイルが変わりました。');
  const output = execFileSync(path, args, {
    shell: false, windowsHide: true, timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (orcaExecutableIdentity(path) !== identity) throw new Error('Orca の実行ファイルが変わりました。');
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output));
}

function sameOrcaPath(expected, actual) {
  const driveAbsolute = /^[a-z]:[\\/]/i;
  return expected === actual || (process.platform === 'win32' &&
    driveAbsolute.test(expected) && driveAbsolute.test(actual) &&
    expected.replaceAll('\\', '/') === actual.replaceAll('\\', '/'));
}

function checkOrcaRepositories(repositories, executable, revalidate = false) {
  const repoIds = new Set();
  const selectors = new Set();
  const fail = (reason) => {
    if (revalidate) {
      throw new Error(`確認中に Orca の照会先または登録情報が変わったか、再確認できなかったため中止しました（${reason}）。初期化を再実行し、プレビューを確認してください。`);
    }
    throw new Error(`Orca で指定のローカル Git ルートを照合できませんでした（${reason}）。登録先を確認するか、--orca を外して再実行してください。`);
  };
  for (const repository of repositories) {
    let envelope;
    try {
      envelope = orcaJson(executable, ['worktree', 'show', '--worktree', `path:${repository.path}`, '--json']);
    } catch {
      fail('照会・解析失敗');
    }
    const result = envelope?.result;
    const worktree = result?.worktree;
    const address = worktree?.address;
    const repoId = worktree?.repoId;
    const selector = address?.worktree;
    if (envelope?.ok !== true || envelope.error != null || result?.error != null || worktree?.error != null ||
        address?.error != null || typeof worktree?.path !== 'string') fail('応答不正');
    if (!sameOrcaPath(repository.path, worktree.path)) fail('パス不一致');
    if (worktree.isArchived !== false || worktree.isBare !== false) fail('状態不一致');
    if (address?.environment !== 'local') fail('環境不一致');
    if (typeof repoId !== 'string' || !isSafeCell(repoId) || !/^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(repoId) ||
        typeof selector !== 'string' || !isSafeCell(selector) ||
        !/^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(selector)) fail('識別子不正');
    if (repoIds.has(repoId) || selectors.has(selector)) fail('識別子重複');
    if (revalidate && (repository.repoId !== repoId || repository.selector !== selector)) fail('登録情報変更');
    repoIds.add(repoId);
    selectors.add(selector);
    if (!revalidate) Object.assign(repository, { repoId, selector });
  }
}

async function selectOrcaModel(repositories, executable, agent, ask) {
  let common;
  for (const { selector } of repositories) {
    try {
      const envelope = orcaJson(executable, ['agent', 'models', '--agent', agent, '--worktree', selector, '--json']);
      const ids = readCatalogIds(0, agent, envelope);
      if (typeof ids === 'string') throw new Error();
      // Keep the first listing's order, even when later listings use a different one.
      common = common ? common.filter((id) => ids.has(id)) : [...ids].filter(isModelId);
    } catch {
      throw new Error('Orca のモデル一覧を確認できませんでした。台帳は作成しません。');
    }
  }
  if (!common.length) throw new Error('すべての Git ルートに共通する有効なモデル ID がありません。');
  common.forEach((id, index) => console.log(`  ${index + 1}. ${id}`));
  const answer = await ask('Worker モデル ID の番号（既定なし）:');
  const index = Number(answer);
  if (!Number.isSafeInteger(index) || index < 1 || index > common.length || String(index) !== answer) {
    throw new Error('一覧にある番号を半角数字で入力してください。');
  }
  return common[index - 1];
}

function distributionVersion(templates) {
  const head = entry(join(distribution, '.git')) && gitRoot(distribution) === distribution &&
    git(distribution, 'rev-parse', '--verify', 'HEAD');
  if (head && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(head)) return `Git HEAD: \`${head}\``;
  const hash = createHash('sha256');
  const files = ['tools/init.mjs', 'tools/distribution-lock.mjs', 'tools/runtime.cjs', 'tools/git-prerequisite.mjs', 'dist/init.mjs', 'dist/catalog.mjs'];
  const inputs = [
    ...files.map((name) => [name, readFileSync(join(distribution, name))]),
    ...filenames.map((name, index) => [`templates/workspace/${name}`, templates[index]]),
  ];
  for (const [name, bytes] of inputs) {
    hash.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return `初期化ツール・台帳テンプレートの内容指紋（SHA-256）: \`${hash.digest('hex')}\``;
}

async function main(args) {
  const nodeIssue = runtime.nodeIssue(process.version);
  if (nodeIssue) throw new Error(nodeIssue);
  if (args.length === 1 && args[0] === '--help') {
    console.log(`使い方: node tools/init.mjs [--dry-run] [--orca [--orca-cli <絶対パス>] [--select-model <copilot|codex>]] または --menu / --help
--menu は初回案内を表示します。他の引数とは併用できません。既定はオフライン手入力です。
メニューの 6 は親フォルダ直下の独立した Git リポジトリを検出し、選択分だけを Orca で照合して新規作成または既存製品に追加します。
メニューの 7 は Orca に接続せず、既存製品の直近の一括追加を復旧します。
Node.js ${runtime.nodeMinimum} 以上の正式版が必要です。台帳操作には Git ${gitMinimum} 以上の正式版も必要です。メニューの 0（終了）と 3（環境診断）は Git 未導入でも選べます。
通常は非公開ルート、製品 ID、Worker モデル ID、Git ルートを順に入力します。
非公開ルートは空行でホーム直下の OWC-Private。新規の場合は既存の親の直下を指定してください。
Git ルートは1行に1件入力し、空行で終了します。パスはローカルの絶対パスを指定してください。
パスを囲む二重引用符はそのまま貼り付けられます。
プレビューの後に yes と入力すると、入力した Git ルートと保存先を再確認し、非公開ルートの Projects 配下に台帳2枚を新規作成します。
--dry-run は台帳の全文を表示し、台帳を書き込みません。既存の製品フォルダは上書きしません。
配布専用 Clone では、プレビュー中も更新・初期化の同時実行を拒否します。
保存は Windows または Linux に対応します。Linux では /usr/bin/python3 と renameat2(RENAME_NOREPLACE) に対応した環境が必要です。
--orca は入力した Git ルートだけをローカル Orca に照会し、repo ID とセレクターを確認します。yes の後に同じ CLI で再照会します。--dry-run と併用できます。
--orca-cli <絶対パス> は Linux 専用。--orca と併用し、信頼できる orca-ide を明示します。Windows は PATH 上の orca.exe のみです。
--select-model <copilot|codex> は --orca と併用します。モデル ID の手入力を省き、Git ルート照合後に共通の候補を番号で選びます。既定値はありません。
メニューを使わない場合、--orca を付けなければ Orca に接続せず、--select-model を付けなければモデル一覧を照会しません。設定は変更しません。`);
    return;
  }
  const menu = args.length === 1 && args[0] === '--menu';
  const flags = new Set();
  let orcaPath;
  let modelAgent;
  for (let i = 0; !menu && i < args.length; i++) {
    const arg = args[i];
    if (flags.has(arg) || !['--dry-run', '--orca', '--orca-cli', '--select-model'].includes(arg)) {
      throw new Error('不明または重複した引数です。--help を参照してください。');
    }
    flags.add(arg);
    if (arg === '--orca-cli') {
      orcaPath = args[++i];
      if (!orcaPath || !isAbsolute(orcaPath)) throw new Error('--orca-cli には orca-ide の絶対パスが必要です。');
    } else if (arg === '--select-model') {
      modelAgent = args[++i];
      if (modelAgent !== 'copilot' && modelAgent !== 'codex') throw new Error('--select-model には copilot または codex を指定してください。');
    }
  }
  if (orcaPath && !flags.has('--orca')) throw new Error('--orca-cli は --orca と併用してください。');
  if (modelAgent && !flags.has('--orca')) throw new Error('--select-model は --orca と併用してください。');
  const dotGit = join(distribution, '.git');
  const release = entry(dotGit)?.isDirectory() ? acquireDistributionLock(dotGit) : undefined;
  try {
    const explicitExecutable = orcaPath && explicitOrcaExecutable(orcaPath);
    await runInitialization(flags, explicitExecutable, modelAgent, menu);
  } finally {
    release?.();
  }
}

async function runInitialization(flags, explicitExecutable, modelAgent, menu) {
  let dryRun = flags.has('--dry-run');
  const checkGitPrerequisite = () => {
    const cwd = process.cwd();
    gitExecutable = findGit(cwd);
    requireGit(gitExecutable, gitFlags, cwd, gitEnv);
  };
  if (!menu) checkGitPrerequisite();

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt) => {
    console.log(prompt);
    const { done, value } = await lines.next();
    if (done) throw new Error('入力が終了したため中止しました。');
    return value;
  };
  let menuQuery = false;
  let bulk = false;
  let restore = false;
  try {
    if (menu) {
      const choice = await ask(`初回セットアップ（Worker は起動しません）
  1. オフライン手入力（既定）
  2. オフラインプレビュー（保存しない）
  3. 環境診断（CLI のバージョン、Orca の導入済み Skill を照会。保存なし）
  4. Orca 登録照合（モデルは手入力。入力した Git ルートの worktree show のみ）
  5. Orca 登録照合とモデル選択（入力した Git ルートと選んだ Agent のみ照会）
  6. 親直下の Git を一括検出（製品の新規作成・既存製品への追加）
  7. 既存製品の直近の一括追加を復旧（Orca 不要）
  0. 終了
番号（半角数字、空行で 1）:`);
      if (choice === '0') return;
      if (!['', '1', '2', '3', '4', '5', '6', '7'].includes(choice)) throw new Error('一覧にある番号を半角数字で入力してください。');
      dryRun = choice === '2';
      if (choice === '3') {
        const diagnosis = spawnSync(process.execPath, [join(distribution, 'tools', 'doctor.mjs')], {
          shell: false, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'],
        });
        if (diagnosis.status !== 0) {
          if (diagnosis.status === null) console.error('環境診断を実行できませんでした。');
          console.error(offlineResume);
          process.exitCode = diagnosis.status ?? 1;
        }
        return;
      }
      checkGitPrerequisite();
      bulk = choice === '6';
      restore = choice === '7';
      if (choice === '4' || choice === '5' || bulk) {
        menuQuery = true;
        flags.add('--orca');
      }
      if (choice === '5') {
        const agentChoice = await ask('モデル一覧の照会先（既定なし）: 1. Copilot　2. Codex');
        if (agentChoice !== '1' && agentChoice !== '2') throw new Error('1 または 2 を半角数字で入力してください。');
        modelAgent = agentChoice === '1' ? 'copilot' : 'codex';
      }
    }
    const defaultRoot = join(homedir(), 'OWC-Private');
    const rootAnswer = await ask(bulk || restore ? '非公開ルート（絶対パス、空行で中止）:' :
      `非公開ルート（絶対パス、空行で ${isSafeCell(defaultRoot) ? defaultRoot : 'ホーム直下の OWC-Private'}）:`);
    if ((bulk || restore) && rootAnswer === '') return cancel();
    const privateInput = rootAnswer === '' ? defaultRoot : unquotePath(rootAnswer);
    const initialLocation = privateLocation(privateInput);
    const id = await ask('製品 ID:');
    if ((bulk || restore) && id === '') return cancel();
    if (!isProjectId(id)) throw new Error('製品 ID に使用できない文字、末尾、または予約名があります。');
    const scope = bulk || restore ? bulkDestination(privateInput, id) : undefined;
    const existing = Boolean(scope?.productIdentity);
    const options = { root: initialLocation.canonical, project: id };
    const destinationChanged = () => new Error('確認中に保存先が変わったため中止しました。');
    const checkDestination = () => {
      if (scope && !sameSnapshot(bulkDestination(privateInput, id), scope)) throw destinationChanged();
    };
    if (scope && !sameSnapshot(scope.location, initialLocation)) throw destinationChanged();
    if (restore && !existing) throw new Error('復旧対象の既存製品がありません。非公開ルートと製品 ID を確認してください。');
    if (bulk || restore) {
      console.log('競合防止のため、同じ非公開ルート内の他製品の台帳と active タスク票もローカルで照合します。');
    }
    if (restore) return await applyExistingPlan(options, ask, checkDestination);
    const initialPlan = existing ? undefined : planDestination(privateInput, id, []);
    if (initialPlan && !sameSnapshot(initialPlan.location, initialLocation)) {
      throw destinationChanged();
    }
    let parent;
    let repositories = [];
    const revalidate = () => {
      if (parent && !sameSnapshot(privateLocation(parent.path), parent)) {
        throw new Error('確認中に親フォルダが変わったため中止しました。');
      }
      revalidateRepositories(repositories, bulk);
    };
    if (bulk) {
      const input = await ask('Git リポジトリの親フォルダ（絶対パス、直下のみ検出、空行で中止）:');
      if (input === '') return cancel();
      parent = privateLocation(unquotePath(input));
      const candidates = discoverRepositories(parent, initialLocation.canonical);
      if (!candidates.length) {
        console.log('親フォルダ直下に独立した Git リポジトリがありません。');
        return cancel();
      }
      candidates.forEach(({ path }, i) => console.log(`  ${i + 1}. ${path}`));
      const selection = await ask('対象を all または番号（空白・カンマ区切りで複数可）で明示してください。空行で中止:');
      if (selection === '') return cancel();
      repositories = selectRepositories(candidates, selection);
    }
    let model;
    if (!modelAgent && !existing) {
      model = await ask('Worker モデル ID:');
      if (bulk && model === '') return cancel();
      if (!isModelId(model)) throw new Error('Worker の明示的なモデル ID を指定してください。auto・既定値・例示値は使用できません。');
    }
    while (!bulk) {
      const input = await ask('既存の Git ルート（絶対パス、1行に1件、空行で終了）:');
      if (input === '') break;
      const snapshot = readRepository(input);
      const { path, gitDir } = snapshot;
      disjoint(distribution, path);
      for (const repository of repositories) {
        if (relative(repository.gitDir, gitDir) === '') throw new Error('同じ Git リポジトリを複数回指定できません。');
        disjoint(repository.path, path);
      }
      repositories.push({ ...snapshot, input, snapshot });
    }
    if (!repositories.length) throw new Error('Git ルートを1件以上指定してください。');
    checkDestination();
    const plan = existing ? undefined : planDestination(privateInput, id, repositories);
    if (!sameSnapshot(plan, initialPlan)) {
      throw destinationChanged();
    }
    let executable;
    if (flags.has('--orca')) {
      if (bulk) revalidate();
      const path = explicitExecutable ?? orcaExecutable();
      executable = { path, identity: orcaExecutableIdentity(path) };
      if (menu) console.log(bulk ? '選択した Git ルートだけを worktree show で照合します。' : modelAgent
        ? `入力した Git ルートを worktree show で照合し、agent models --agent ${modelAgent} で共通モデルを照会します。`
        : '入力した Git ルートだけを worktree show で照合します。');
      checkOrcaRepositories(repositories, executable);
      if (modelAgent) model = await selectOrcaModel(repositories, executable, modelAgent, ask);
      menuQuery = false;
    }
    const revalidateSelection = () => {
      revalidate();
      if (executable) {
        checkOrcaRepositories(repositories, executable, true);
        // An Orca lookup can take time; check the local inputs again before writing.
        revalidate();
      }
    };
    if (existing) {
      revalidate();
      return await applyExistingPlan({ ...options, repositories }, ask, checkDestination, revalidateSelection);
    }
    const { privateRoot, destination } = plan;
    const templates = filenames.map((name) => readFileSync(join(distribution, 'templates', 'workspace', name)));
    const version = distributionVersion(templates);
    const documents = [fillProject(templates[0].toString('utf8'), { privateRoot, destination, id, model, version, repositories }),
      fillRepositories(templates[1].toString('utf8'), repositories)];
    let checkNew;
    let reviewed;
    if (bulk) {
      const { checkNewBulk } = await import('./repositories.mjs');
      checkNew = () => checkNewBulk({ root: privateRoot, project: id, repositories, documents });
      checkDestination();
      revalidate();
      reviewed = checkNew();
    }
    console.log(`プレビュー: ${destination}`);
    if (dryRun) {
      for (const [index, name] of filenames.entries()) console.log(`\n--- ${name} ---\n${documents[index]}`);
      console.log('ドライラン: 書き込みませんでした。');
      return;
    }
    console.log(`  作成: ${filenames.join(', ')}${plan.location.exists ? '' : '（非公開ルートも新規作成）'}`);
    console.log(`  Worker モデル ID: ${model}`);
    for (const { path, base, repoId, selector } of repositories) {
      const orca = repoId ? `、repo ID: ${repoId}、セレクター: ${selector}` : '';
      console.log(`  Git: ${path}（ベース: ${base ?? '未確認'}${orca}）`);
    }
    if (bulk ? !await confirmBulk(ask) : await ask('台帳を作成しますか？ 作成する場合は yes と入力してください:') !== 'yes') return cancel();
    revalidateSelection();
    const current = planDestination(privateInput, id, repositories);
    if (!sameSnapshot(current, plan)) {
      throw destinationChanged();
    }
    if (checkNew && !isDeepStrictEqual(checkNew(), reviewed)) {
      throw new Error('確認中に他製品の台帳・タスク票などの照合結果が変わったため中止しました。');
    }
    writeDocuments(plan, id, documents);
    console.log('台帳2枚を作成しました。');
  } catch (error) {
    if (menuQuery) console.error(offlineResume);
    throw error;
  } finally {
    rl.close();
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const reasons = {
    ENOENT: 'パスが存在しないか、リンク先を確認できません。',
    ENOTDIR: 'パスの途中にディレクトリではない項目があります。',
    EEXIST: '保存先が既に存在します。上書き・統合はしません。',
    EACCES: 'パスへのアクセス権がありません。',
    EPERM: 'パスへのアクセス権がありません。',
  };
  console.error(`初期化できません: ${reasons[error.code] ?? error.code ?? error.message}`);
  process.exitCode = 1;
}
