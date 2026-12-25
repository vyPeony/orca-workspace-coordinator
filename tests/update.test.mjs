import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runUpdate } from '../tools/update.mjs';
const refs = 'refs/orca-workspace-coordinator';
const launchers = ['Setup.cmd', 'Update.cmd', 'Rollback.cmd'];
const doctor = ['Doctor.cmd', 'tools/doctor.mjs', 'dist/doctor.mjs'];
const runtimeFiles = ['tools/runtime.cjs', 'tools/git-prerequisite.mjs'];
const essentials = [
  ...launchers, ...doctor, ...runtimeFiles,
  'README.md', 'docs/update.md', 'tools/update.mjs', 'tools/init.mjs', 'dist/init.mjs',
  'tools/check-model.mjs', 'dist/catalog.mjs', 'templates/bot/SOUL.md',
  ...['ARCHITECTURE', 'DECISION', 'PROJECT', 'REPOSITORIES', 'TASK'].map((name) => `templates/workspace/${name}.md`),
];
const fixtureEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^git_/i.test(key)));
const git = (cwd, ...args) => execFileSync('git', [
  '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', '-c', 'core.hooksPath=/dev/null', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...fixtureEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
const put = (root, path, contents = '架空の配布ファイル\n') => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
};

function fixture(t, { oldUpdater = true, oldMissing = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), '配布 更新-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const repo = join(root, 'clone');
  const origin = join(root, 'origin.git');
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, source);
  function commit(cwd) {
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    return git(cwd, 'rev-parse', 'HEAD');
  }
  function publish() {
    const sha = commit(source);
    git(origin, 'fetch', source, 'refs/heads/main:refs/heads/main');
    return sha;
  }
  function publishTreePaths(paths) {
    // 問題のあるパスは checkout せず、架空 Git のインデックスだけに作る。
    const blob = git(source, 'rev-parse', 'HEAD:README.md');
    for (const path of paths) {
      git(source, '-c', 'core.ignoreCase=false', '-c', 'core.protectNTFS=false',
        'update-index', '--add', '--cacheinfo', `100644,${blob},${path}`);
    }
    git(source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    git(origin, 'fetch', source, 'refs/heads/main:refs/heads/main');
  }
  for (const file of essentials) {
    if ((file !== 'tools/update.mjs' || oldUpdater) && !oldMissing.includes(file)) put(source, file);
  }
  put(source, '.gitignore', 'ignored/\n');
  const old = publish();
  git(root, 'clone', origin, repo);
  const head = () => git(repo, 'rev-parse', 'HEAD');
  const branch = () => git(repo, 'branch', '--show-current');
  const logs = [];
  const run = (...args) => {
    return runUpdate(args, { cwd: repo, repoUrl: origin, output: (line) => logs.push(line) });
  };
  return { root, source, repo, origin, old, head, branch, commit, publish, publishTreePaths, run, logs };
}

function distributionState(f) {
  return [f.head(), f.branch(), git(f.repo, 'for-each-ref', 'refs/heads/main', 'refs/remotes/origin', refs),
    git(f.repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored')];
}

function rejectsCandidate(f, reason) {
  const before = distributionState(f);
  for (const args of [['--check'], []]) {
    assert.throws(() => f.run(...args), reason);
    assert.deepEqual(distributionState(f), before);
  }
}

for (const missing of [...[...launchers, ...doctor, ...runtimeFiles].map((file) => [file]), launchers, doctor, runtimeFiles]) {
  test(`取得先の欠落を適用前に拒否する: ${missing.join(', ')}`, (t) => {
    const f = fixture(t);
    put(f.source, 'README.md', '二版\n');
    f.publish();
    f.run(); // 既存の管理 ref も保持することを確認する。
    for (const file of missing) rmSync(join(f.source, file));
    f.publish();
    rejectsCandidate(f, (error) => /必須ファイル/.test(error.message)
      && missing.every((file) => error.message.includes(file)));
  });
}

for (const missing of ['Update.cmd', ...doctor, ...runtimeFiles]) {
  test(`旧版の部分欠落を main・復旧先・detached HEAD で拒否する: ${missing}`, (t) => {
    const f = fixture(t, { oldMissing: [missing] });
    put(f.source, missing);
    const latest = f.publish();
    const reason = (error) => /必須ファイル/.test(error.message) && error.message.includes(missing);
    rejectsCandidate(f, reason);
    assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));

    // 旧 updater で更新済みだった Clone の管理 ref を再現する。
    git(f.repo, 'fetch', 'origin');
    git(f.repo, 'merge', '--ff-only', latest);
    git(f.repo, 'update-ref', `${refs}/previous`, f.old);
    git(f.repo, 'update-ref', `${refs}/updated`, latest);
    const beforeRollback = distributionState(f);
    assert.throws(() => f.run('--rollback'), reason);
    assert.deepEqual(distributionState(f), beforeRollback);

    git(f.repo, 'switch', '--detach', f.old);
    git(f.repo, 'update-ref', `${refs}/rolled-back`, f.old);
    rejectsCandidate(f, reason);
  });
}

for (const oldMissing of [doctor, [...launchers, ...doctor], runtimeFiles]) {
  test(`旧版の一式未導入は更新・巻き戻し・main 復帰が可能: ${oldMissing.join(', ')}`, (t) => {
    const f = fixture(t, { oldMissing });
    for (const file of oldMissing) put(f.source, file);
    const latest = f.publish();
    f.run();
    assert.equal(f.head(), latest);
    f.run('--rollback');
    assert.equal(f.head(), f.old);
    assert.equal(f.branch(), '');
    for (const file of oldMissing) assert.ok(!existsSync(join(f.repo, file)));
    const detached = distributionState(f);
    f.run('--check');
    assert.deepEqual(distributionState(f), detached);
    f.run();
    assert.equal(f.head(), latest);
    assert.equal(f.branch(), 'main');
    for (const file of oldMissing) assert.ok(existsSync(join(f.repo, file)));
  });
}

for (const paths of [
  ['docs/Example.md', 'docs/example.md'],
  ['nested/Sample/one.md', 'nested/sample/two.md'],
  ['nested/Item', 'nested/item/child.md'],
]) {
  test(`大小文字衝突を適用前に拒否する: ${paths.join(', ')}`, (t) => {
    const f = fixture(t);
    f.publishTreePaths(paths);
    rejectsCandidate(f, /大小文字.*衝突/);
  });
}

for (const path of ['CoN', 'docs/nUl.txt', 'nested/AuX.data/child.md',
  'docs/COM1.tar.gz', 'docs/lpt².log', 'docs/PrN .txt', 'docs/CONOUT$.log']) {
  test(`Windows 予約名を適用前に拒否する: ${path}`, (t) => {
    const f = fixture(t);
    f.publishTreePaths([path]);
    rejectsCandidate(f, /Windows.*予約名/);
  });
}

test('予約名と似ている通常名は更新できる', (t) => {
  const f = fixture(t);
  const paths = ['docs/CONSOLE.md', 'docs/LPT10.txt', 'docs/COM0.txt', 'docs/NUL-backup.md'];
  f.publishTreePaths(paths);
  f.run();
  assert.equal(f.head(), git(f.origin, 'rev-parse', 'main'));
  for (const path of paths) assert.ok(existsSync(join(f.repo, path)));
});

test('確認はチェックアウトせず、更新と再実行は正確な差分を表示する', (t) => {
  const f = fixture(t);
  put(f.source, 'templates/bot/SOUL.md', '改訂版\n');
  put(f.source, 'docs/update.md', '更新手順\n');
  put(f.source, 'tools/extra.mjs', 'throw new Error("must not run");\n');
  const latest = f.publish();
  f.run('--check');
  assert.equal(f.head(), f.old);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), f.old);
  assert.equal(git(f.repo, 'for-each-ref', 'refs/orca-workspace-coordinator'), '');
  assert.match(f.logs.join('\n'), /テンプレート.*templates\/bot\/SOUL\.md/s);
  assert.match(f.logs.join('\n'), /文書.*docs\/update\.md/s);
  assert.match(f.logs.join('\n'), /コード.*tools\/extra\.mjs/s);
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  f.run();
  assert.equal(f.head(), latest);
  assert.match(f.logs.at(-1), /変更なし/);
});

test('巻き戻しはオフラインで一度だけ実行し、次回更新は main に復帰する', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '改訂版\n');
  const latest = f.publish();
  f.run();
  const offlineOrigin = `${f.origin}.offline`;
  renameSync(f.origin, offlineOrigin);
  f.run('--rollback');
  assert.equal(f.head(), f.old);
  assert.equal(f.branch(), '');
  assert.equal(git(f.repo, 'rev-parse', 'main'), latest);
  assert.throws(() => f.run('--rollback'), /巻き戻し/);
  renameSync(offlineOrigin, f.origin);
  f.run('--check');
  assert.equal(f.head(), f.old);
  assert.equal(f.branch(), '');
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
});

test('新版なしで main に復帰した後は同じ更新を再度巻き戻せない', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const latest = f.publish();
  f.run();
  f.run('--rollback');
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  assert.throws(() => f.run('--rollback'), /巻き戻し/);
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
});

test('巻き戻し中に新版が出たら main に復帰し、更新前の main を保持する', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const second = f.publish();
  f.run();
  f.run('--rollback');
  put(f.source, 'README.md', '三版\n');
  const third = f.publish();
  f.run();
  assert.equal(f.head(), third);
  assert.equal(f.branch(), 'main');
  f.run('--rollback');
  assert.equal(f.head(), second);
});

test('古い管理 ref や手動で外した HEAD では巻き戻し・復帰しない', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const latest = f.publish();
  f.run();
  git(f.repo, 'switch', '--detach', f.old);
  assert.throws(() => f.run(), /管理された巻き戻し/);
  git(f.repo, 'switch', 'main');
  git(f.repo, 'update-ref', `${refs}/updated`, f.old);
  assert.throws(() => f.run('--rollback'), /巻き戻し/);
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
});

test('旧版に updater がなければ更新は可能だが、巻き戻してツールを失わない', (t) => {
  const f = fixture(t, { oldUpdater: false });
  put(f.source, 'tools/update.mjs');
  const latest = f.publish();
  f.run();
  assert.throws(() => f.run('--rollback'), /tools\/update\.mjs/);
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
});

for (const [name, dirty] of [
  ['未追跡', (f) => put(f.repo, 'notes.md')],
  ['無視', (f) => put(f.repo, 'ignored/notes.md')],
  ['追跡済み', (f) => put(f.repo, 'README.md', '編集\n')],
  ['インデックス', (f) => { put(f.repo, 'notes.md'); git(f.repo, 'add', 'notes.md'); }],
  ['assume-unchanged', (f) => { git(f.repo, 'update-index', '--assume-unchanged', 'README.md'); put(f.repo, 'README.md', '編集\n'); }],
]) {
  test(`${name}の変更を取得前に拒否する`, (t) => {
    const f = fixture(t);
    dirty(f);
    assert.throws(() => f.run(), /クリーンではありません/);
    assert.equal(f.head(), f.old);
    assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
  });
}

test('事前の origin/main と分岐したローカルの main を拒否する', (t) => {
  const f = fixture(t);
  put(f.source, 'upstream.md');
  const remote = f.publish();
  git(f.repo, 'fetch', 'origin');
  put(f.repo, 'local.md');
  const local = f.commit(f.repo);
  assert.throws(() => f.run(), /分岐/);
  assert.equal(f.head(), local);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), remote);
});

test('取得前の origin/main より遅れている main は早送りできる', (t) => {
  const f = fixture(t);
  put(f.source, 'new.md');
  const remote = f.publish();
  git(f.repo, 'fetch', 'origin');
  f.run();
  assert.equal(f.head(), remote);
});

test('配布元 main の強制巻き戻しは見つけても追跡 ref を巻き戻さない', (t) => {
  const f = fixture(t);
  put(f.source, 'new.md');
  const latest = f.publish();
  f.run();
  git(f.origin, 'update-ref', 'refs/heads/main', f.old);
  assert.throws(() => f.run('--check'), /早送りできない/);
  assert.equal(f.head(), latest);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), latest);
});

test('ZIP は親 Git を探索せず、リンクされた Worktree も拒否する', (t) => {
  const f = fixture(t);
  const zip = join(f.repo, 'zip');
  put(zip, 'README.md');
  assert.throws(() => runUpdate([], { cwd: zip, repoUrl: f.origin }), /配布専用 Clone のルート/);
  const other = join(f.root, 'worktree');
  git(f.repo, 'worktree', 'add', '--detach', other);
  assert.throws(() => runUpdate([], { cwd: other, repoUrl: f.origin }), /Worktree/);
  assert.equal(f.head(), f.old);
});

test('進行中の操作は取得前に拒否する', (t) => {
  const f = fixture(t);
  put(f.repo, '.git/MERGE_HEAD', `${f.old}\n`);
  assert.throws(() => f.run('--check'), /進行中/);
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
});

test('必須ファイル削除を見つけたら作業ツリーも ref も変更しない', (t) => {
  const f = fixture(t);
  rmSync(join(f.source, 'templates/workspace/TASK.md'));
  f.publish();
  assert.throws(() => f.run(), /必須.*TASK\.md/);
  assert.equal(f.head(), f.old);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), f.old);
});

for (const mode of ['120000', '160000']) {
  test(`受信した特殊モード ${mode} をチェックアウトしない`, (t) => {
    const f = fixture(t);
    const object = mode === '160000' ? f.old : git(f.source, 'rev-parse', 'HEAD:README.md');
    git(f.source, 'update-index', '--add', '--cacheinfo', `${mode},${object},unsafe`);
    git(f.source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    git(f.origin, 'fetch', f.source, 'main:main');
    assert.throws(() => f.run(), /通常ファイル以外/);
    assert.equal(f.head(), f.old);
    assert.ok(!existsSync(join(f.repo, 'unsafe')));
  });
}

test('ユーザー設定の origin URL 書き換えを拒否する', (t) => {
  const f = fixture(t);
  const cfg = join(f.root, 'global.cfg');
  git(f.root, 'config', '--file', cfg, 'url.file:///not-used.insteadOf', f.origin);
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = cfg;
  try {
    assert.throws(() => f.run(), /URL 書き換え/);
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = before;
  }
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
});

test('更新・巻き戻し・復帰で Git hook を実行しない', (t) => {
  const f = fixture(t);
  put(f.source, 'new.md');
  const latest = f.publish();
  const hooks = join(f.repo, '.git', 'custom-hooks');
  git(f.repo, 'config', 'core.hooksPath', hooks);
  for (const hook of ['post-merge', 'post-checkout', 'reference-transaction']) {
    put(hooks, hook, '#!/bin/sh\nprintf hook > ran-hook\n');
    chmodSync(join(hooks, hook), 0o755);
  }
  f.run();
  f.run('--rollback');
  f.run();
  assert.equal(f.head(), latest);
  assert.ok(!existsSync(join(f.repo, 'ran-hook')));
});

test('実 CLI は非公式 origin を受け付けず、--help に通信は不要', (t) => {
  const f = fixture(t);
  const script = join(f.repo, 'tools', 'update.mjs');
  copyFileSync(fileURLToPath(new URL('../tools/update.mjs', import.meta.url)), script);
  for (const name of ['runtime.cjs', 'git-prerequisite.mjs']) {
    copyFileSync(fileURLToPath(new URL(`../tools/${name}`, import.meta.url)), join(dirname(script), name));
  }
  f.commit(f.repo);
  // CMD やショートカットが別のカレントディレクトリから起動しても、配布物自身だけを対象にする。
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: f.source, encoding: 'utf8' });
  assert.match(run('--help').stdout, /使い方/);
  const refusal = run('--check');
  assert.equal(refusal.status, 1);
  assert.match(refusal.stderr, /origin.*一致しません/);
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
});

test('Windows 既定相当の system core.autocrlf で作成された CRLF を未変更と認識する', (t) => {
  const f = fixture(t);
  const cfg = join(f.root, 'system.cfg');
  git(f.root, 'config', '--file', cfg, 'core.autocrlf', 'true');
  const before = process.env.GIT_CONFIG_SYSTEM;
  process.env.GIT_CONFIG_SYSTEM = cfg;
  try {
    rmSync(f.repo, { recursive: true });
    git(f.root, '-c', 'core.autocrlf=true', 'clone', f.origin, f.repo);
    const file = join(f.repo, 'README.md');
    assert.match(readFileSync(file, 'utf8'), /\r\n$/);
    utimesSync(file, 100, 100);
    f.run('--check');
    assert.match(f.logs.at(-1), /変更なし/);
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_SYSTEM;
    else process.env.GIT_CONFIG_SYSTEM = before;
  }
});

test('主ブランチを指すシンボリック追跡 ref を拒否し、HEAD を変更しない', (t) => {
  const f = fixture(t);
  put(f.source, 'new.md');
  f.publish();
  git(f.repo, 'symbolic-ref', 'refs/remotes/origin/main', 'refs/heads/main');
  assert.throws(() => f.run(), /シンボリック ref/);
  assert.equal(f.head(), f.old);
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
});

test('main だけを取得し、別のブランチや main のタグを追跡しない', (t) => {
  const f = fixture(t);
  put(f.source, 'new.md');
  const latest = f.publish();
  git(f.origin, 'update-ref', 'refs/heads/other', latest);
  git(f.origin, 'update-ref', 'refs/tags/test-release', latest);
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(git(f.repo, 'for-each-ref', 'refs/remotes/origin/other', 'refs/tags'), '');
});

test('Git の前提不足では版照会だけで停止し、更新・確認・巻き戻しは何も書かない', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '新版の架空ファイル\n');
  f.publish();
  const bin = join(f.root, 'bin');
  const log = join(f.root, 'git-commands');
  const shim = join(bin, 'git');
  const before = git(f.repo, 'show-ref');
  const snapshot = () => Object.fromEntries(['HEAD', 'index', 'config', 'logs/HEAD'].map((name) =>
    [name, readFileSync(join(f.repo, '.git', name))]));
  const original = snapshot();
  const entry = new URL('../tools/update.mjs', import.meta.url).href;
  function run(args, version, exit = '0', path = `${bin}${delimiter}${fixtureEnv.PATH}`) {
    const script = `import {runUpdate} from ${JSON.stringify(entry)}; try {
      runUpdate(${JSON.stringify(args)}, {cwd: ${JSON.stringify(f.repo)}, repoUrl: ${JSON.stringify(f.origin)}});
    } catch (e) { console.error(e.message); process.exitCode = 1; }`;
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: f.root, timeout: 10000,
      env: { ...fixtureEnv, HOME: f.root, PATH: path, FAKE_LOG: log, FAKE_VERSION: version, FAKE_EXIT: exit,
        GIT_DIR: '/fictional/other-git', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor',
        GIT_CONFIG_VALUE_0: 'fictional-command', GIT_CONFIG_GLOBAL: '/fictional/other-config' }, encoding: 'utf8' });
  }
  put(f.root, 'bin/git', `#!/bin/sh
printf '%s|%s|%s|%s|%s|%s|%s\n' "$*" "$GIT_DIR" "$GIT_CONFIG_COUNT" "$GIT_CONFIG_GLOBAL" "$GIT_CONFIG_NOSYSTEM" "$GIT_NO_LAZY_FETCH" "$GIT_TERMINAL_PROMPT" >> "$FAKE_LOG"
printf '%s\n' "$FAKE_VERSION"
exit "$FAKE_EXIT"
`);
  chmodSync(shim, 0o755);
  for (const args of [[], ['--check'], ['--rollback']]) {
    for (const [version, exit, reason] of [['git version 2.49.99', '0', /未対応/],
      ['private-invalid-version', '0', /応答形式/], ['private-invalid-version', '93', /照会失敗/]]) {
      put(f.root, 'git-commands', '');
      const result = run(args, version, exit);
      assert.equal(result.status, 1, result.error?.message);
      assert.match(result.stderr, /Git.*2\.50\.0/);
      assert.match(result.stderr, reason);
      assert.doesNotMatch(result.stderr, /private-invalid-version|fictional-command/);
      const calls = readFileSync(log, 'utf8').trim().split('\n');
      assert.equal(calls.length, 1);
      assert.match(calls[0], /^--no-pager --no-optional-locks --no-replace-objects .* --version\|\|\|\/dev\/null\|1\|1\|0$/);
    }
  }
  const missing = run(['--check'], '', '0', join(f.root, 'no-git'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Git.*未検出.*2\.50\.0/);
  assert.equal(f.head(), f.old);
  assert.equal(git(f.repo, 'show-ref'), before);
  assert.deepEqual(snapshot(), original);
  assert.equal(existsSync(join(f.repo, '.git', 'FETCH_HEAD')), false);

  // 境界の版表示だけを合成し、照会以外は実際の Git を使用する。
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  put(f.root, 'bin/git', '#!/bin/sh\nfor last do :; done\nif [ "$last" = --version ]; then printf "%s\\n" "$FAKE_VERSION"; exit 0; fi\nexec ' +
    "'" + realGit.replaceAll("'", "'\\''") + "'" + ' "$@"\n');
  const boundary = run(['--check'], 'git version 2.50.0.windows.1');
  assert.equal(boundary.status, 0, boundary.stderr);
  assert.match(boundary.stdout, /README\.md/);
  assert.equal(f.head(), f.old);
});
