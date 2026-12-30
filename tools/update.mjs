import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireDistributionLock } from './distribution-lock.mjs';
import runtime from './runtime.cjs';
import { findGit, gitMinimum, isolatedGitEnv, requireGit } from './git-prerequisite.mjs';

const OFFICIAL = 'https://github.com/vyPeony/orca-workspace-coordinator.git';
const MAIN = 'refs/heads/main';
const JOURNAL = 'owc-update.json';
const COMPLETE = '{"version":1,"state":"complete"}\n';
const REPAIR = 'Git の状態を変更せず、docs/update.md の「うまくいかない場合」に従って確認してください。';
const TRACKING = 'refs/remotes/origin/main';
const PREVIOUS = 'refs/orca-workspace-coordinator/previous';
const UPDATED = 'refs/orca-workspace-coordinator/updated';
const ROLLED_BACK = 'refs/orca-workspace-coordinator/rolled-back';
const TOOL = 'tools/update.mjs';
const LOCK_MODULE = 'tools/distribution-lock.mjs';
const LAUNCHERS = ['Setup.cmd', 'Update.cmd', 'Rollback.cmd'];
const DOCTOR = ['Doctor.cmd', 'tools/doctor.mjs', 'dist/doctor.mjs'];
const RUNTIME_FILES = ['tools/runtime.cjs', 'tools/git-prerequisite.mjs'];
const WINDOWS_DEVICE = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i;
const WORKSPACE = ['Trial.cmd', 'Dashboard.cmd', 'tools/workspace.mjs', 'dist/workspace.mjs',
  'tools/workspace-trial.mjs', 'tools/workspace-dashboard.mjs', 'tools/dashboard.html'];
const REQUIRED = [
  'README.md', 'docs/update.md', TOOL, 'tools/init.mjs', 'dist/init.mjs',
  'tools/check-model.mjs', 'dist/catalog.mjs', 'templates/bot/SOUL.md',
  ...['ARCHITECTURE', 'DECISION', 'PROJECT', 'REPOSITORIES', 'TASK'].map((name) => `templates/workspace/${name}.md`),
];
const HELP = `使い方: 配布専用 Clone のルートで node tools/update.mjs [--check | --expect SHA | --rollback | --help]
  指定なし   origin/main を確認し、早送りだけで更新（巻き戻し中は main に復帰）
  --check    main を取得して差分と版固定コマンドを表示（Git オブジェクトと FETCH_HEAD のみ更新）
  --expect SHA  取得した main が指定した完全 SHA（小文字の16進数40桁）と一致する場合だけ更新
  --rollback 最後の更新直前の版へ一回だけ移動（通信なし、detached HEAD）
  --help     この説明を表示
更新対象はこのスクリプトを含む配布フォルダだけです。
ZIP・開発用・個人データのある Clone では使わないでください。通常の完全 Clone と Git ${gitMinimum} 以上・Node.js ${runtime.nodeMinimum} 以上の正式版が必要です。
同じ Clone で別の更新・初期化が進行中なら中止します。他の Git 操作やファイル編集とは同時に実行しないでください。
未完了の移動記録がある場合は通信や変更をせず診断し、docs/update.md を案内します。
旧版にこのツールがない場合や管理 ref が未確定の場合は自動で巻き戻しできません。
配布物の互換性や内容の安全性は保証しません。`;

// 一般的な専用 Clone の設定だけで操作する。外部フィルター・部分 Clone・疎チェックアウト等は非対応。
const LOCAL_KEYS = new Set(`core.repositoryformatversion core.filemode core.bare core.logallrefupdates
core.ignorecase core.symlinks core.autocrlf core.eol core.safecrlf core.precomposeunicode core.hookspath
core.protectntfs core.protecthfs remote.origin.url remote.origin.fetch branch.main.remote branch.main.merge`
  .split(/\s+/));
const OPERATIONS = ['MERGE_HEAD', 'MERGE_AUTOSTASH', 'AUTO_MERGE', 'CHERRY_PICK_HEAD', 'REVERT_HEAD',
  'REBASE_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer', 'BISECT_START', 'BISECT_LOG', 'index.lock'];
const stop = (message) => { throw new Error(message); };
const metadata = (path) => lstatSync(path, { throwIfNoEntry: false });
const records = (text) => text.split('\0').slice(0, -1);

function readJournal(dotGit) {
  if (metadata(join(dotGit, `${JOURNAL}.tmp`))) return {}; // 書き込み途中は判定しない。
  const path = join(dotGit, JOURNAL);
  const file = metadata(path);
  if (!file) return null;
  if (!file.isFile() || file.size > 4096) return {};
  const text = readFileSync(path, 'utf8');
  if (text === COMPLETE) return null;
  const data = JSON.parse(text);
  return data?.version === 1 && data.state === 'pending' ? data : {};
}

function journalStatus(dotGit) {
  try { return readJournal(dotGit); } catch { return {}; }
}

function writeJournal(dotGit, text) {
  const path = join(dotGit, JOURNAL);
  const pending = `${path}.tmp`;
  writeFileSync(pending, text, { flag: 'wx', mode: 0o600, flush: true });
  renameSync(pending, path);
}

const FETCH_TIMEOUT_MS = 60_000;

// 同期 API からも、別の Node プロセスで Git の実 PID と期限を管理する。
// 配布済みの単一ファイルで動くよう、監視処理はこのファイルに含める。
function watchFetch() {
  const { spawn, spawnSync } = require('node:child_process');
  const { join } = require('node:path');
  const [limit, executable, ...args] = process.argv.slice(1);
  const windows = process.platform === 'win32';
  if (windows && !process.env.SystemRoot) { process.exitCode = 126; return; }
  const git = spawn(executable, args, { detached: !windows, windowsHide: true, stdio: 'ignore' });
  const timer = setTimeout(() => {
    let stopped = true;
    if (windows) {
      const taskkill = join(process.env.SystemRoot, 'System32', 'taskkill.exe');
      const result = spawnSync(taskkill, ['/PID', String(git.pid), '/T', '/F'],
        { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      stopped = result.status === 0;
    } else {
      try { process.kill(-git.pid, 'SIGKILL'); }
      catch (error) { stopped = error.code === 'ESRCH'; }
    }
    process.exitCode = stopped ? 124 : 126;
    if (!stopped) git.kill('SIGKILL');
    // 停止を確認できない場合は再試行を案内しない。
    setTimeout(() => { process.exitCode = 126; git.unref(); }, 1000).unref();
  }, Number(limit));
  git.once('error', () => { clearTimeout(timer); process.exitCode ??= 127; });
  git.once('exit', (status) => { clearTimeout(timer); process.exitCode ??= status === 0 ? 0 : 1; });
}

// repoUrl と短い期限は隔離済みのローカル Git fixture 専用。CLI からは指定できない。
export function runUpdate(args, { cwd = process.cwd(), repoUrl = OFFICIAL, output = console.log, fetchTimeoutMs } = {}) {
  const nodeIssue = runtime.nodeIssue(process.version);
  if (nodeIssue) stop(nodeIssue);
  if (args.length === 1 && args[0] === '--help') return output(HELP);
  const expected = args[0] === '--expect' && args.length === 2 && typeof args[1] === 'string'
    && args[1].length === 40 && /^[0-9a-f]{40}$/.test(args[1]) ? args[1] : '';
  if (!expected && (args.length > 1 || (args.length && !['--check', '--rollback'].includes(args[0])))) {
    stop('引数が不正です。--help を参照してください。');
  }

  cwd = realpathSync(cwd);
  const dotGit = join(cwd, '.git');
  if (!metadata(dotGit)?.isDirectory()) stop('配布専用 Clone のルートで実行してください（ZIP・リンクされた Worktree は対象外）。');
  const lockPresent = () => Boolean(metadata(join(dotGit, 'owc-operation.lock')));
  function diagnose(record, busy) {
    let evidence;
    if (['merge', 'rollback', 'restore'].includes(record.kind)) {
      try {
        evidence = runInClone([], cwd, dotGit, repoUrl, output, { diagnosis: record });
        if (JSON.stringify(journalStatus(dotGit)) !== JSON.stringify(record)) evidence = undefined;
      } catch { /* 記録・Git 状態を確認できない場合は候補を出さない。 */ }
    }
    const prefix = busy ? '別の更新または初期化が進行中か、ロックが残っています。\n' : '';
    const versions = evidence
      ? `管理 ref の確定前の状態です（実行中の可能性があります）。\n現行版: ${evidence.to}\n直前の復旧先: ${evidence.from}\n`
      : '更新の中断状態を特定できません。\n';
    stop(`${prefix}${versions}${REPAIR}`);
  }
  const journal = journalStatus(dotGit);
  if (journal) diagnose(journal, lockPresent());
  let release;
  try {
    release = acquireDistributionLock(dotGit);
  } catch (error) {
    const pending = journalStatus(dotGit);
    if (pending) diagnose(pending, lockPresent());
    throw error;
  }
  try {
    const pending = journalStatus(dotGit);
    if (pending) diagnose(pending, false);
    return runInClone(args, cwd, dotGit, repoUrl, output, { expected, fetchTimeoutMs });
  } finally {
    release();
  }
}

function runInClone(args, cwd, dotGit, repoUrl, output, { diagnosis, expected, fetchTimeoutMs } = {}) {
  if (!metadata(join(dotGit, 'config'))?.isFile() || metadata(join(dotGit, 'commondir'))) {
    stop('配布専用 Clone のルートで実行してください（ZIP・リンクされた Worktree は対象外）。');
  }
  const fetchHead = metadata(join(dotGit, 'FETCH_HEAD'));
  if (fetchHead && !fetchHead.isFile()) stop('通常ファイルではない FETCH_HEAD が見つかりました。');
  if (['shallow', 'info/grafts', 'objects/info/alternates'].some((path) => metadata(join(dotGit, path)))) {
    stop('履歴を省略・変更・共有する Clone は対象外です。');
  }

  const lookupEnv = { ...process.env };
  for (const key of Object.keys(lookupEnv)) {
    if (/^git_/i.test(key) && !/^GIT_CONFIG_(?:GLOBAL|SYSTEM|NOSYSTEM|COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/i.test(key)) delete lookupEnv[key];
  }
  const env = isolatedGitEnv('/dev/null');
  if (diagnosis) {
    env.GIT_ALLOW_PROTOCOL = '';
    lookupEnv.GIT_ALLOW_PROTOCOL = '';
    lookupEnv.GIT_NO_LAZY_FETCH = '1';
  }
  lookupEnv.NoDefaultCurrentDirectoryInExePath = '1';
  const flags = ['--no-pager', '--no-optional-locks', '--no-replace-objects',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
    '-c', 'core.protectNTFS=true', '-c', 'core.protectHFS=true', '-c', 'credential.helper=',
    '-c', 'http.followRedirects=false', '-c', 'http.sslVerify=true', '-c', 'protocol.ext.allow=never',
    '-c', 'protocol.allow=never', '-c', `protocol.${repoUrl === OFFICIAL ? 'https' : 'file'}.allow=always`,
    '-c', 'fetch.fsckObjects=true', ...(process.platform === 'win32' ? ['-c', 'http.sslBackend=schannel'] : [])];
  const executable = findGit(cwd);
  requireGit(executable, flags, cwd, env);
  function command(params, { input, statuses = [0], lookup = false } = {}) {
    const result = spawnSync(executable, [...flags, ...params], { cwd, env: lookup ? lookupEnv : env,
      encoding: 'utf8', windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024, input });
    // Git の出力には個人パスや URL が含まれ得るので、失敗時は操作名だけを表示する。
    if (result.error || !statuses.includes(result.status) || (diagnosis && result.stderr)) stop(`Git の ${params[0]} に失敗しました。`);
    return result;
  }
  const git = (...params) => command(params).stdout;
  const oid = (ref) => git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const optionalOid = (ref) => command(['rev-parse', '--verify', '--quiet', ref], { statuses: [0, 1] }).stdout.trim();
  const ancestor = (older, newer) => command(['merge-base', '--is-ancestor', older, newer], { statuses: [0, 1] }).status === 0;
  const symbolic = (ref) => command(['symbolic-ref', '-q', '--no-recurse', ref], { statuses: [0, 1] }).stdout.trim();
  const branch = () => symbolic('HEAD');
  function directRefs() {
    if ([MAIN, TRACKING, PREVIOUS, UPDATED, ROLLED_BACK].some(symbolic)) stop('管理対象にシンボリック ref があります。');
  }

  const keys = records(git('config', '--local', '--no-includes', '--null', '--name-only', '--list'));
  if (keys.some((key) => !LOCAL_KEYS.has(key))) stop('専用 Clone に未対応のローカル Git 設定があります。');
  if (realpathSync(git('rev-parse', '--show-toplevel').replace(/\r?\n$/, '')) !== cwd) stop('Git ルートが一致しません。');
  const exact = (key, value) => git('config', '--local', '--null', '--get-all', key) === `${value}\0`;
  if (!exact('remote.origin.url', repoUrl) || [false, true].some((lookup) =>
    command(['remote', 'get-url', '--all', 'origin'], { lookup }).stdout.replace(/\r?\n$/, '') !== repoUrl)) {
    stop('origin が指定された配布元と一致しません（URL 書き換えも対象）。');
  }
  directRefs();
  if (!exact('branch.main.remote', 'origin') || !exact('branch.main.merge', MAIN)
      || git('rev-parse', '--symbolic-full-name', 'main@{upstream}').trim() !== TRACKING) {
    stop('main が origin/main を追跡していません。');
  }
  // 改行形式だけは Clone 時の通常設定と揃える。外部プログラムを起動する設定は取り込まない。
  for (const [key, allowed] of [['core.autocrlf', /^(true|false|input|yes|no|on|off|[01])$/i], ['core.eol', /^(lf|crlf|native)$/i]]) {
    const result = command(['config', '--null', '--get', key], { lookup: true, statuses: [0, 1] });
    if (result.status === 0) {
      const value = records(result.stdout)[0] || (key === 'core.autocrlf' ? 'true' : '');
      if (!allowed.test(value)) stop('Git の改行設定を確認できません。');
      flags.push('-c', `${key}=${value}`);
    }
  }
  function clean() {
    if (OPERATIONS.some((name) => metadata(join(dotGit, name)))) stop('Git 操作が進行中です。');
    if (records(git('ls-files', '-v', '-z')).some((entry) => !entry.startsWith('H '))
        || git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none')) {
      stop('作業ツリーまたはインデックスがクリーンではありません（未追跡・無視ファイルを含む）。');
    }
  }
  clean();
  const head = oid('HEAD');
  const main = oid(MAIN);
  const tracking = oid(TRACKING);
  const current = branch();
  if (!ancestor(main, tracking)) stop('main にローカルコミットがあるか、取得前の origin/main と分岐しています。');

  function inspectTree(commit, { needsUpdater = true, candidate = false } = {}) {
    const files = new Set();
    const names = new Map();
    // -t で親ディレクトリも列挙し、ファイルと同じ名前空間で比較する。
    for (const entry of records(git('ls-tree', '-r', '-t', '-z', commit))) {
      const split = entry.indexOf('\t');
      const mode = entry.slice(0, split);
      const directory = mode.startsWith('040000 tree ');
      if (!directory && !/^100(?:644|755) blob /.test(mode)) stop('配布ツリーに通常ファイル以外（リンク・サブモジュール等）があります。');
      const path = entry.slice(split + 1);
      // 親も個別に列挙されるため、各エントリの末尾成分を検査すればよい。
      if (WINDOWS_DEVICE.test(path.slice(path.lastIndexOf('/') + 1))) {
        stop(`配布ツリーに Windows の予約名があります: ${JSON.stringify(path)}`);
      }
      const key = path.toUpperCase();
      if (names.has(key)) stop(`配布ツリーに大小文字を区別しない名前の衝突があります: ${JSON.stringify(names.get(key))}, ${JSON.stringify(path)}`);
      names.set(key, path);
      if (!directory) files.add(path);
    }
    const missing = REQUIRED.filter((file) => (needsUpdater || file !== TOOL) && !files.has(file));
    if (candidate) {
      missing.push(...[LOCK_MODULE, 'dist/worker-record.mjs', 'tools/verify.mjs'].filter(file => !files.has(file)));
    }
    // 旧版に限り、各組が一式未導入なら許容する。
    for (const group of [LAUNCHERS, DOCTOR, RUNTIME_FILES, WORKSPACE]) {
      if (candidate || group.some((file) => files.has(file))) {
        missing.push(...group.filter((file) => !files.has(file)));
      }
    }
    if (missing.length) stop(`配布ツリーに必須ファイルがありません: ${missing.join(', ')}`);
  }
  inspectTree(main, { needsUpdater: false });

  function summarize(from, to) {
    if (from === to) return output('変更なし。');
    const changes = records(git('diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', from, to, '--'));
    const paths = new Set();
    output(`版: ${from} → ${to}`);
    for (let i = 0; i < changes.length; i += 2) {
      const [action, file] = changes.slice(i, i + 2);
      const isTemplate = file.startsWith('templates/');
      if (file === 'docs/bot.md') paths.add('docs/bot.md');
      if (isTemplate) paths.add('templates/');
      const kind = isTemplate ? 'テンプレート（SOUL 含む）'
        : /^(?:docs\/|.*\.md$)/i.test(file) ? '文書' : 'コード・その他';
      output(`${kind}: ${action} ${JSON.stringify(file)}`);
    }
    if (!paths.size) return;
    output('Bot 規則・テンプレートの差分は、配布フォルダで次のコマンドを実行して確認できます。');
    output(`git --no-pager --no-replace-objects diff --no-ext-diff --no-textconv --no-renames ${from} ${to} -- ${[...paths].join(' ')}`);
    output('配布版の切り替え後、既存の Bot 設定や台帳に必要な箇所だけ手動で反映してください。自動上書きは行いません。');
  }

  const previous = optionalOid(PREVIOUS);
  const updated = optionalOid(UPDATED);
  const rolledBack = optionalOid(ROLLED_BACK);
  const managed = [previous, updated, rolledBack];
  const absent = '0'.repeat(main.length);
  function updateRefs(...updates) {
    directRefs();
    command(['update-ref', '--no-deref', '--stdin'], { input: `${updates.join('\n')}\n` });
  }

  function unchanged() {
    clean();
    directRefs();
    if (oid('HEAD') !== head || branch() !== current || oid(MAIN) !== main || oid(TRACKING) !== tracking
        || optionalOid(PREVIOUS) !== previous || optionalOid(UPDATED) !== updated || optionalOid(ROLLED_BACK) !== rolledBack) {
      stop('確認中に Git の状態が変わりました。');
    }
  }
  function savedHead() {
    return previous && updated === main && previous !== main
      && optionalOid(`${previous}^{commit}`) === previous && ancestor(previous, main) ? previous : '';
  }
  if (diagnosis) {
    const { kind, from, to, tracking: wasTracking, managed: wasManaged } = diagnosis;
    const full = new RegExp(`^[0-9a-f]{${head.length}}$`);
    if (typeof from !== 'string' || typeof to !== 'string' || !full.test(from) || !full.test(to)
        || from === to || head !== to || wasTracking !== tracking
        || !Array.isArray(wasManaged) || wasManaged.length !== managed.length
        || !managed.every((value, i) => value === wasManaged[i])
        || optionalOid('HEAD') !== head || optionalOid(MAIN) !== main || optionalOid(TRACKING) !== tracking) return;
    if (kind === 'merge') {
      // 初回には管理 ref がない。祖先であるだけではなく Git の移動元と照合する。
      if (current !== MAIN || main !== to || tracking !== to || oid('FETCH_HEAD') !== to
          || optionalOid('ORIG_HEAD') !== from || optionalOid(`${from}^{commit}`) !== from || !ancestor(from, to)
          || rolledBack || ((previous || updated) && (updated !== from || !previous || previous === from
            || optionalOid(`${previous}^{commit}`) !== previous || !ancestor(previous, from)))) return;
    } else if (kind === 'rollback') {
      if (current || main !== from || savedHead() !== to || rolledBack) return;
    } else if (kind === 'restore') {
      if (current !== MAIN || main !== to || savedHead() !== from || rolledBack !== from) return;
    } else return;
    inspectTree(from, { needsUpdater: kind !== 'merge' });
    inspectTree(to, { candidate: kind === 'merge' });
    unchanged();
    return { from, to };
  }
  function intent(kind, from, to, beforeTracking, beforeManaged) {
    writeJournal(dotGit, `${JSON.stringify({ version: 1, state: 'pending', kind, from, to,
      tracking: beforeTracking, managed: beforeManaged })}\n`);
  }
  const complete = () => writeJournal(dotGit, COMPLETE);
  if (args[0] === '--rollback') {
    const saved = current === MAIN && !rolledBack ? savedHead() : '';
    if (!saved) stop('管理された更新直後の main からだけ巻き戻しできます。');
    inspectTree(saved);
    summarize(head, saved);
    unchanged();
    intent('rollback', head, saved, tracking, managed);
    git('switch', '--detach', '--no-overwrite-ignore', saved);
    if (oid('HEAD') !== saved || branch()) stop('巻き戻し結果を確認できません。');
    updateRefs(`verify ${PREVIOUS} ${saved}`, `verify ${UPDATED} ${main}`, `create ${ROLLED_BACK} ${saved}`);
    complete();
    output('配布物を巻き戻しました。次回の通常更新で main に復帰します。');
    return;
  }

  const detached = current === '';
  if (detached) {
    if (savedHead() !== head || rolledBack !== head) stop('管理された巻き戻しではない detached HEAD です。');
    inspectTree(head);
  } else if (current !== MAIN) stop('main のクリーンな配布 Clone で実行してください。');

  const limit = repoUrl !== OFFICIAL && Number.isInteger(fetchTimeoutMs)
    && fetchTimeoutMs > 0 && fetchTimeoutMs < FETCH_TIMEOUT_MS ? fetchTimeoutMs : FETCH_TIMEOUT_MS;
  const fetch = spawnSync(process.execPath, ['--input-type=commonjs', '-e', `(${watchFetch})()`, '--', String(limit), executable,
    ...flags, 'fetch', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance', '--no-write-commit-graph',
    '--refmap=', 'origin', MAIN], { cwd, env: { ...env, NODE_OPTIONS: '' }, stdio: 'ignore', windowsHide: true });
  if (fetch.status === 124) stop('配布元の取得がタイムアウトしました。接続を確認し、同じ操作を再試行してください。');
  if (fetch.status === 1) stop('配布元の取得に失敗しました。接続と配布元の状態を確認し、回復後に同じ操作を再試行してください。');
  if (fetch.status === 126) stop('取得プロセスの停止を確認できません。再実行せず、Git の実行状態を確認してください。');
  if (fetch.status !== 0) stop('Git の取得を実行できませんでした。');
  const target = oid('FETCH_HEAD');
  if (expected && target !== expected) {
    stop('取得した main が指定した版と一致しません。再度 node ./tools/update.mjs --check で確認してください。');
  }
  if (!ancestor(tracking, target)) stop('配布元の main が早送りできない形で変更されています。');
  inspectTree(target, { candidate: true });
  summarize(head, target);
  if (args[0] === '--check') return output(`node ./tools/update.mjs --expect ${target}`);
  if (!detached && main === target) return;

  unchanged();
  if (detached) {
    intent('restore', head, main, tracking, managed);
    git('switch', '--no-guess', '--no-overwrite-ignore', 'main');
    if (oid('HEAD') !== main || branch() !== MAIN) stop('main への復帰結果を確認できません。');
    updateRefs(`delete ${PREVIOUS} ${previous}`, `delete ${UPDATED} ${updated}`, `delete ${ROLLED_BACK} ${rolledBack}`);
    complete();
    if (main === target) return output('main に復帰しました。新しい更新はありません。');
  }
  if (target !== tracking) git('update-ref', '--no-deref', TRACKING, target, tracking);
  intent('merge', main, target, target, detached ? ['', '', ''] : managed);
  git('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--no-edit', target);
  if (oid('HEAD') !== target || branch() !== MAIN) stop('更新結果を確認できません。');
  updateRefs(
    `update ${PREVIOUS} ${main} ${detached ? absent : previous || absent}`,
    `update ${UPDATED} ${target} ${detached ? absent : updated || absent}`,
    !detached && rolledBack ? `delete ${ROLLED_BACK} ${rolledBack}` : `verify ${ROLLED_BACK} ${absent}`,
  );
  complete();
  output('更新しました。個人用テンプレートや Bot の設定には反映していません。');
}

const script = fileURLToPath(import.meta.url);
if (process.argv[1] && metadata(resolve(process.argv[1])) && realpathSync(resolve(process.argv[1])) === realpathSync(script)) {
  try {
    runUpdate(process.argv.slice(2), { cwd: dirname(dirname(script)) });
  } catch (error) {
    console.error(`配布更新を中止: ${error.code ? 'ファイルまたは作業場所を確認できません。' : error.message}`);
    process.exitCode = 1;
  }
}
