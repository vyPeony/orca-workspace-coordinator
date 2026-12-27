import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const windows = process.platform === 'win32';
const distribution = fileURLToPath(new URL('../', import.meta.url));
const updater = new URL('./update.mjs', import.meta.url).href;
const main = 'refs/heads/main';
const files = [
  'Trial.cmd', 'Dashboard.cmd', 'tools/workspace.mjs', 'dist/workspace.mjs', 'dist/worker-record.mjs',
  'tools/workspace-trial.mjs', 'tools/workspace-dashboard.mjs', 'tools/dashboard.html',
  'README.md', 'docs/update.md', 'tools/update.mjs', 'tools/init.mjs', 'tools/distribution-lock.mjs', 'dist/init.mjs',
  'tools/doctor.mjs', 'dist/doctor.mjs', 'tools/check-model.mjs', 'dist/catalog.mjs',
  'tools/verify.mjs', 'tools/verify-update.mjs', 'tools/git-prerequisite.mjs', 'tools/runtime.cjs',
  'Setup.cmd', 'Doctor.cmd', 'Verify.cmd', 'Update.cmd', 'Rollback.cmd', 'templates/bot/SOUL.md',
  ...['ARCHITECTURE', 'DECISION', 'PROJECT', 'REPOSITORIES', 'TASK'].map((name) => `templates/workspace/${name}.md`),
];
const phases = [
  { label: '更新確認（--check）', args: ['--check'], revision: 'old', branch: 'main', diff: ['old', 'latest'] },
  { label: '更新適用', args: [], revision: 'latest', branch: 'main', diff: ['old', 'latest'],
    message: '更新しました。個人用テンプレートや Bot の設定には反映していません。' },
  { label: '変更なし', args: [], revision: 'latest', branch: 'main', message: '変更なし。' },
  { label: '巻き戻し（--rollback）', args: ['--rollback'], revision: 'old', branch: '', diff: ['latest', 'old'],
    message: '配布物を巻き戻しました。次回の通常更新で main に復帰します。' },
  { label: 'main復帰', args: [], revision: 'latest', branch: 'main', diff: ['old', 'latest'],
    message: 'main に復帰しました。新しい更新はありません。' },
];

function demand(ok) {
  if (!ok) throw new Error();
}

const local = (path) => isAbsolute(path) && (!windows || /^[a-z]:[\\/]/i.test(path));
const outside = (parent, path) => {
  const rel = relative(parent, path);
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
};
const entry = (path) => lstatSync(path, { throwIfNoEntry: false });

function temporaryBase() {
  demand(local(tmpdir()));
  const base = realpathSync.native(tmpdir());
  demand(local(base) && outside(realpathSync.native(distribution), base));
  for (let dir = base;; dir = dirname(dir)) {
    demand(!entry(join(dir, '.git')) && !(entry(join(dir, 'HEAD')) &&
      (entry(join(dir, 'objects')) || entry(join(dir, 'commondir')))));
    if (dir === dirname(dir)) return base;
  }
}

function gitExecutable() {
  const name = windows ? 'git.exe' : 'git';
  const original = realpathSync.native(distribution);
  const cwd = realpathSync.native(process.cwd());
  for (const value of (process.env.PATH ?? '').split(delimiter)) {
    const dir = value.replace(/^"(.*)"$/, '$1');
    if (!local(dir)) continue;
    try {
      const bin = realpathSync.native(dir);
      const exe = realpathSync.native(join(bin, name));
      if (!local(bin) || !local(exe) || !outside(original, bin) || !outside(original, exe) ||
          relative(cwd, bin) === '' || relative(cwd, dirname(exe)) === '' || !entry(exe)?.isFile()) continue;
      accessSync(exe, constants.X_OK);
      return { bin, exe };
    } catch { /* Try the next absolute Git installation. */ }
  }
  throw new Error();
}

function run(executable, args, cwd, env, input) {
  const result = spawnSync(executable, args, {
    cwd, env, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    encoding: 'utf8', windowsHide: true, shell: false, timeout: 15000,
    killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
  });
  demand(!result.error && result.status === 0);
  return result.stdout;
}

function setup(root, { bin, exe }) {
  const home = join(root, 'home');
  const hooks = join(root, 'no-hooks');
  const config = join(home, 'empty.gitconfig');
  mkdirSync(home);
  mkdirSync(hooks);
  writeFileSync(config, '');
  // 設定・フック・認証情報・Node の起動設定を親プロセスから引き継がない。
  const env = {
    ...(windows ? Object.fromEntries(['SystemRoot', 'WINDIR'].filter((key) => process.env[key])
      .map((key) => [key, process.env[key]])) : {}),
    PATH: bin, NoDefaultCurrentDirectoryInExePath: '1', LC_ALL: 'C',
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, TMPDIR: root, TEMP: root, TMP: root,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_ATTR_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
  };
  const git = (cwd, args, input) => run(exe, ['--no-pager', '--no-optional-locks', '--no-replace-objects',
    '-c', `core.hooksPath=${hooks}`, '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always',
    '-c', 'credential.helper=', ...args], cwd, env, input).trim();
  const origin = join(root, 'origin.git');
  const repoUrl = pathToFileURL(origin).href;
  const clone = join(root, 'clone');
  git(root, ['init', '--quiet', '--bare', '--template=', '--object-format=sha1', '-b', 'main', origin]);
  const object = (type, input) => git(origin, ['hash-object', '-t', type, '-w', '--stdin'], input);
  const common = object('blob', '架空の配布ファイル\n');
  const identity = 'Fixture <fixture@example.invalid> 1700000000 +0000';
  function revision(number, parent) {
    const tree = new Map();
    const readme = object('blob', `架空の配布版 ${number}\n`);
    for (const file of files) {
      let dir = tree;
      const segments = file.split('/');
      for (const name of segments.slice(0, -1)) {
        if (!dir.has(name)) dir.set(name, new Map());
        dir = dir.get(name);
      }
      dir.set(segments.at(-1), file === 'README.md' ? readme : common);
    }
    function writeTree(dir) {
      return git(origin, ['mktree'], [...dir].map(([name, value]) => value instanceof Map
        ? `040000 tree ${writeTree(value)}\t${name}\n` : `100644 blob ${value}\t${name}\n`).join(''));
    }
    return object('commit', `tree ${writeTree(tree)}\n${parent ? `parent ${parent}\n` : ''}` +
      `author ${identity}\ncommitter ${identity}\n\nFixture ${number}\n`);
  }
  const old = revision(1);
  git(origin, ['update-ref', main, old]);
  git(root, ['clone', '--quiet', '--no-local', '--template=', repoUrl, clone]);
  const latest = revision(2, old);
  git(origin, ['update-ref', main, latest, old]);
  const personal = join(root, 'personal');
  mkdirSync(join(personal, 'Projects', 'TrialAtlas'), { recursive: true });
  writeFileSync(join(personal, 'Projects', 'TrialAtlas', 'PROJECT.md'), '架空の個人用台帳\n');
  writeFileSync(join(personal, 'Projects', 'TrialAtlas', 'REPOSITORIES.md'), '架空の登録先\n');
  return { repoUrl, clone, old, latest, personal, git, env };
}

function snapshot(root) {
  const entries = [];
  function visit(path) {
    const stat = lstatSync(path, { bigint: true });
    const directory = stat.isDirectory();
    demand(entries.length < 32 && (directory || (path !== root && stat.isFile() &&
      stat.nlink === 1n && stat.size <= 65536n)));
    const { dev, ino, mode, mtimeNs, ctimeNs } = stat;
    entries.push([relative(root, path), [dev, ino, mode, mtimeNs, ctimeNs].join(':'),
      directory ? null : readFileSync(path).toString('base64')]);
    if (directory) for (const name of readdirSync(path).sort()) visit(join(path, name));
  }
  visit(root);
  return JSON.stringify(entries);
}

// 現行の runUpdate は種別を返さないため、固定 fixture の通知を種別の証拠にする。
function verifyPhase(phase, { clone, repoUrl, env, old, latest, git }) {
  const revisions = { old, latest };
  const messages = phase.diff
    ? [`版: ${revisions[phase.diff[0]]} → ${revisions[phase.diff[1]]}`, '文書: M "README.md"'] : [];
  if (phase.args[0] === '--check') messages.push(`node ./tools/update.mjs --expect ${latest}`);
  if (phase.message) messages.push(phase.message);
  const code = `import { runUpdate } from ${JSON.stringify(updater)};
    const messages = [];
    runUpdate(${JSON.stringify(phase.args)}, { cwd: process.cwd(), repoUrl: ${JSON.stringify(repoUrl)},
      output: (line) => messages.push(line) });
    process.stdout.write(JSON.stringify(messages));`;
  const actual = run(process.execPath, ['--input-type=module', '--eval', code], clone, env);
  demand(actual === JSON.stringify(messages));
  demand(git(clone, ['rev-parse', '--verify', 'HEAD']) === revisions[phase.revision]);
  demand(git(clone, ['branch', '--show-current']) === phase.branch);
}

export function verifyUpdate() {
  const rows = [...phases.map(({ label }) => label), 'GitHub接続', 'cmd実行']
    .map((label) => ({ label, status: '未実施' }));
  let root;
  let index = 0;
  try {
    const executable = gitExecutable();
    root = mkdtempSync(join(temporaryBase(), 'owc-verify-update-'));
    const fixture = setup(root, executable);
    const before = snapshot(fixture.personal);
    for (; index < phases.length; index++) {
      verifyPhase(phases[index], fixture);
      demand(snapshot(fixture.personal) === before);
      rows[index].status = '合格';
    }
  } catch {
    rows[index].status = '失敗';
  } finally {
    try { if (root) rmSync(root, { recursive: true, force: true, maxRetries: 2 }); }
    catch { rows[Math.min(index, phases.length - 1)].status = '失敗'; }
  }
  return rows;
}
