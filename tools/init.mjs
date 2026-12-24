import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { fillProject, fillRepositories, isModelId, isProjectId, isSafeCell, isSafeComponent } from '../dist/init.mjs';

const realpath = realpathSync.native;
const distribution = realpath(fileURLToPath(new URL('../', import.meta.url)));
const filenames = ['PROJECT.md', 'REPOSITORIES.md'];
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
};

function git(path, ...args) {
  try {
    return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', path, ...args], {
      env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\r?\n$/, '');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Git が見つかりません。');
    return undefined;
  }
}

function gitRoot(path) {
  const root = git(path, 'rev-parse', '--show-toplevel');
  return root === undefined ? undefined : realpath(root);
}

function baseBranch(path) {
  const prefix = 'refs/remotes/origin/';
  const ref = git(path, 'symbolic-ref', '--quiet', `${prefix}HEAD`);
  if (!ref?.startsWith(prefix) || ref === `${prefix}HEAD`) return undefined;
  const name = ref.slice(prefix.length);
  if (isSafeCell(name) && git(path, 'show-ref', '--verify', '--quiet', '--', ref) !== undefined) return name;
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

function directoryIdentity(stats) {
  if (!stats?.isDirectory() || stats.isSymbolicLink()) {
    throw new Error('保存先とその親には、リンクではない実ディレクトリを指定してください。');
  }
  const { dev, ino } = stats;
  return `${dev}:${ino}`;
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

function planDestination(privateInput, id, repositories) {
  const location = privateLocation(privateInput);
  const { canonical: privateRoot } = location;
  disjoint(privateRoot, distribution);
  for (const { path, gitDir } of repositories) {
    disjoint(privateRoot, path);
    disjoint(privateRoot, gitDir);
  }

  const projects = join(privateRoot, 'Projects');
  const projectsEntry = entry(projects);
  const projectsIdentity = projectsEntry && directoryIdentity(projectsEntry);
  outsideGit(projects);
  const destination = join(projects, id);
  if (entry(destination)) {
    throw new Error(`製品フォルダは既に存在します: ${destination}。上書き・統合はしません。既存の台帳を使うか、別の製品 ID を指定してください。`);
  }
  return { privateRoot, destination, location, projectsIdentity };
}

function writeDocuments({ location, projectsIdentity }, id, documents) {
  function enter(name, expected) {
    if (directoryIdentity(entry(name)) !== expected) throw new Error('確認中に保存先が変わったため中止しました。');
    process.chdir(name);
    if (directoryIdentity(entry('.')) !== expected) throw new Error('確認中に保存先が変わったため中止しました。');
  }

  function createAndEnter(name) {
    mkdirSync(name, { mode: 0o700 });
    enter(name, directoryIdentity(entry(name)));
  }

  // Walk the checked directories before using single-component relative writes,
  // so an ancestor's name is not resolved again after entering it.
  const { root } = parse(location.path);
  const parts = relative(root, location.path).split(sep).filter(Boolean);
  enter(root, location.identities[0]);
  for (const [index, part] of parts.entries()) {
    const expected = location.identities[index + 1];
    if (expected) enter(part, expected);
    else createAndEnter(part);
  }
  if (projectsIdentity) enter('Projects', projectsIdentity);
  else createAndEnter('Projects');
  createAndEnter(id);
  for (const [index, name] of filenames.entries()) {
    writeFileSync(name, documents[index], { flag: 'wx', mode: 0o600 });
  }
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

function fillOrcaRepositories(repositories, explicitExecutable) {
  const executable = explicitExecutable ?? orcaExecutable();
  const repoIds = new Set();
  const selectors = new Set();
  for (const repository of repositories) {
    try {
      const output = execFileSync(executable, ['worktree', 'show', '--worktree', `path:${repository.path}`, '--json'], {
        shell: false, windowsHide: true, timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(output));
      const result = envelope?.result;
      const worktree = result?.worktree;
      const address = worktree?.address;
      const repoId = worktree?.repoId;
      const selector = address?.worktree;
      if (envelope?.ok !== true || envelope.error != null || result?.error != null || worktree?.error != null ||
          address?.error != null || worktree?.path !== repository.path || worktree.isArchived !== false || worktree.isBare !== false ||
          address?.environment !== 'local' || typeof repoId !== 'string' || !isSafeCell(repoId) ||
          !/^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(repoId) || typeof selector !== 'string' || !isSafeCell(selector) ||
          !/^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(selector) ||
          repoIds.has(repoId) || selectors.has(selector)) throw new Error();
      repoIds.add(repoId);
      selectors.add(selector);
      Object.assign(repository, { repoId, selector });
    } catch {
      throw new Error(`Orca で指定のローカル Git ルートを照合できませんでした: ${repository.path}。登録先を確認するか、--orca を外して再実行してください。`);
    }
  }
}

function distributionVersion(templates) {
  const head = entry(join(distribution, '.git')) && gitRoot(distribution) === distribution &&
    git(distribution, 'rev-parse', '--verify', 'HEAD');
  if (head && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(head)) return `Git HEAD: \`${head}\``;
  const hash = createHash('sha256');
  const files = ['tools/init.mjs', 'dist/init.mjs', ...filenames.map((name) => `templates/workspace/${name}`)];
  const bytes = [...files.slice(0, 2).map((name) => readFileSync(join(distribution, name))), ...templates];
  for (const [index, name] of files.entries()) {
    hash.update(`${name}\0${bytes[index].length}\0`).update(bytes[index]);
  }
  return `初期化ツール・台帳テンプレートの内容指紋（SHA-256）: \`${hash.digest('hex')}\``;
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`使い方: node tools/init.mjs [--dry-run] [--orca [--orca-cli <絶対パス>]] または --help
Git と Node.js が必要です。非公開ルート、製品 ID、Worker モデル ID、Git ルートを順に入力します。
非公開ルートは空行でホーム直下の OWC-Private。新規の場合は既存の親の直下を指定してください。
Git ルートは1行に1件入力し、空行で終了します。パスはローカルの絶対パスを指定してください。
パスを囲む二重引用符はそのまま貼り付けられます。
プレビューの後に yes と入力すると、非公開ルートの Projects 配下に台帳2枚を新規作成します。
--dry-run は台帳の全文を表示するだけで、書き込みません。既存の製品フォルダは上書きしません。
--orca は入力した Git ルートだけをローカル Orca に照会し、repo ID とセレクターを確認します。--dry-run と併用できます。
--orca-cli <絶対パス> は Linux 専用。--orca と併用し、信頼できる orca-ide を明示します。Windows は PATH 上の orca.exe のみです。
通常は Orca に接続しません。モデルや設定の照会・変更は行いません。`);
    return;
  }
  const flags = new Set();
  let orcaPath;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (flags.has(arg) || !['--dry-run', '--orca', '--orca-cli'].includes(arg)) {
      throw new Error('不明または重複した引数です。--help を参照してください。');
    }
    flags.add(arg);
    if (arg === '--orca-cli') {
      orcaPath = args[++i];
      if (!orcaPath || !isAbsolute(orcaPath)) throw new Error('--orca-cli には orca-ide の絶対パスが必要です。');
    }
  }
  if (orcaPath && !flags.has('--orca')) throw new Error('--orca-cli は --orca と併用してください。');
  const explicitExecutable = orcaPath && explicitOrcaExecutable(orcaPath);
  const dryRun = flags.has('--dry-run');
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt) => {
    console.log(prompt);
    const { done, value } = await lines.next();
    if (done) throw new Error('入力が終了したため中止しました。');
    return value;
  };
  try {
    const defaultRoot = join(homedir(), 'OWC-Private');
    const rootAnswer = await ask(`非公開ルート（絶対パス、空行で ${isSafeCell(defaultRoot) ? defaultRoot : 'ホーム直下の OWC-Private'}）:`);
    const privateInput = rootAnswer === '' ? defaultRoot : unquotePath(rootAnswer);
    const initialLocation = privateLocation(privateInput);
    const id = await ask('製品 ID:');
    if (!isProjectId(id)) throw new Error('製品 ID に使用できない文字、末尾、または予約名があります。');
    const initialPlan = planDestination(privateInput, id, []);
    if (JSON.stringify(initialPlan.location) !== JSON.stringify(initialLocation)) {
      throw new Error('確認中に保存先が変わったため中止しました。');
    }
    const model = await ask('Worker モデル ID:');
    if (!isModelId(model)) throw new Error('Worker の明示的なモデル ID を指定してください。auto・既定値・例示値は使用できません。');
    const repositories = [];
    for (;;) {
      const input = await ask('既存の Git ルート（絶対パス、1行に1件、空行で終了）:');
      if (input === '') break;
      const path = directory(unquotePath(input));
      if (gitRoot(path) !== path) throw new Error('Git 作業ツリーのルートを指定してください。');
      disjoint(distribution, path);
      const commonDir = git(path, 'rev-parse', '--git-common-dir');
      if (!commonDir) throw new Error('Git 管理ディレクトリを確認できません。');
      const gitDir = realpath(resolve(path, commonDir));
      for (const repository of repositories) {
        if (relative(repository.gitDir, gitDir) === '') throw new Error('同じ Git リポジトリを複数回指定できません。');
        disjoint(repository.path, path);
      }
      repositories.push({ path, gitDir, name: basename(path), base: baseBranch(path) });
    }
    if (!repositories.length) throw new Error('Git ルートを1件以上指定してください。');
    const plan = planDestination(privateInput, id, repositories);
    if (JSON.stringify(plan) !== JSON.stringify(initialPlan)) {
      throw new Error('確認中に保存先が変わったため中止しました。');
    }
    if (flags.has('--orca')) fillOrcaRepositories(repositories, explicitExecutable);
    const { privateRoot, destination } = plan;
    const templates = filenames.map((name) => readFileSync(join(distribution, 'templates', 'workspace', name)));
    const version = distributionVersion(templates);
    const documents = [fillProject(templates[0].toString('utf8'), { privateRoot, destination, id, model, version, repositories }),
      fillRepositories(templates[1].toString('utf8'), repositories)];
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
    if (await ask('台帳を作成しますか？ 作成する場合は yes と入力してください:') !== 'yes') {
      console.log('中止しました。書き込みませんでした。');
      return;
    }
    const current = planDestination(privateInput, id, repositories);
    if (JSON.stringify(current) !== JSON.stringify(plan)) {
      throw new Error('確認中に保存先が変わったため中止しました。');
    }
    writeDocuments(plan, id, documents);
    console.log('台帳2枚を作成しました。');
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
