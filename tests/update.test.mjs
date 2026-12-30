import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runUpdate } from '../tools/update.mjs';
const refs = 'refs/orca-workspace-coordinator';
const launchers = ['Setup.cmd', 'Update.cmd', 'Rollback.cmd'];
const doctor = ['Doctor.cmd', 'tools/doctor.mjs', 'dist/doctor.mjs'];
const lockModule = 'tools/distribution-lock.mjs';
const runtimeFiles = ['tools/runtime.cjs', 'tools/git-prerequisite.mjs'];
const workspace = ['Trial.cmd', 'Dashboard.cmd', 'tools/workspace.mjs', 'dist/workspace.mjs',
  'tools/workspace-trial.mjs', 'tools/workspace-dashboard.mjs', 'tools/dashboard.html'];
const essentials = [
  ...workspace, 'tools/verify.mjs', 'dist/worker-record.mjs',
  ...launchers, ...doctor, ...runtimeFiles,
  'README.md', 'docs/update.md', 'tools/update.mjs', lockModule, 'tools/init.mjs', 'dist/init.mjs',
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

function fixture(t, { oldUpdater = true, oldMissing = [], realTools = false } = {}) {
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
  put(source, 'docs/bot.md');
  if (realTools) {
    for (const file of ['tools/workspace.mjs', 'dist/workspace.mjs', 'dist/worker-record.mjs',
      'tools/update.mjs', 'tools/init.mjs', lockModule, ...runtimeFiles, 'dist/init.mjs', 'dist/catalog.mjs',
      'templates/workspace/PROJECT.md', 'templates/workspace/REPOSITORIES.md']) {
      copyFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), join(source, file));
    }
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
    git(f.repo, '--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all', '--ignored')];
}

function rejectsCandidate(f, reason) {
  const before = distributionState(f);
  for (const args of [['--check'], []]) {
    assert.throws(() => f.run(...args), reason);
    assert.deepEqual(distributionState(f), before);
  }
}

for (const missing of [...[...launchers, ...doctor, ...runtimeFiles, ...workspace, 'tools/verify.mjs', 'dist/worker-record.mjs'].map((file) => [file]), launchers, doctor, runtimeFiles, workspace]) {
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

for (const missing of ['Update.cmd', ...doctor, ...runtimeFiles, 'tools/workspace.mjs']) {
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

for (const oldMissing of [doctor, [...launchers, ...doctor], runtimeFiles, [...workspace, 'dist/worker-record.mjs'], ['dist/worker-record.mjs']]) {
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

test('ロックモジュールのない取得先は作業ツリーと ref を変えずに拒否する', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  f.publish();
  f.run(); // 既存の管理 ref も保持することを確認する。
  rmSync(join(f.source, lockModule));
  f.publish();
  rejectsCandidate(f, /必須ファイル.*tools\/distribution-lock\.mjs/);
  assert.ok(existsSync(join(f.repo, lockModule)));
});

const busy = /別の更新または初期化/;
const confirm = '作成する場合は yes と入力してください:';

function overlapFixture(t) {
  const f = fixture(t, { realTools: true });
  const privateRoot = join(f.root, 'Private');
  const product = join(f.root, 'Product');
  const project = join(privateRoot, 'Projects', 'Atlas');
  git(f.root, 'init', product);
  const env = { ...fixtureEnv, HOME: f.root, USERPROFILE: f.root,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  // 公式 URL を使う CLI は呼ばず、既存のローカル配布元注入で同じ更新処理を実行する。
  const updater = (args = []) => ['--input-type=module', '-e', `
    import { runUpdate } from ${JSON.stringify(pathToFileURL(join(f.repo, 'tools/update.mjs')).href)};
    try {
      runUpdate(${JSON.stringify(args)}, { cwd: ${JSON.stringify(f.repo)}, repoUrl: ${JSON.stringify(f.origin)} });
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  `];
  const initializer = (args = []) => [join(f.repo, 'tools/init.mjs'), ...args];
  const input = [privateRoot, 'Atlas', 'vendor/model-1', product, '', ''].join('\n');
  const runNode = (args, input) => spawnSync(process.execPath, args, {
    cwd: f.root, env, input, timeout: 5000, encoding: 'utf8',
  });
  return { ...f, env, privateRoot, project, updater, initializer, input, runNode,
    lock: join(f.repo, '.git', 'owc-operation.lock') };
}

function startNode(t, f, args, marker) {
  const child = spawn(process.execPath, args, { cwd: f.root, env: f.env });
  t.after(() => child.kill());
  child.stdin.on('error', () => {}); // 子の異常終了は close で判定する。
  let stdout = '';
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  const closed = once(child, 'close').then(([status]) => ({ status, stdout, stderr }));
  const ready = Promise.race([
    new Promise((resolve) => child.stdout.setEncoding('utf8').on('data', (text) => {
      stdout += text;
      if (stdout.includes(marker)) resolve();
    })),
    closed.then(({ status }) => assert.fail(`待機点に到達せず終了: ${status}\n${stderr}`)),
  ]);
  return { child, ready, closed };
}

test('初期化の確認待ち中は別プロセスの更新・確認・巻き戻しを拒否する', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  const path = 'templates/workspace/PROJECT.md';
  put(f.source, path, `${readFileSync(join(f.source, path), 'utf8')}\n新版の目印\n`);
  const latest = f.publish();
  const first = startNode(t, f, f.initializer(), confirm);
  first.child.stdin.write(f.input);
  await first.ready;
  for (const args of [[], ['--check'], ['--rollback']]) {
    const result = f.runNode(f.updater(args));
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, busy);
  }
  assert.equal(f.head(), f.old);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), f.old);
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
  assert.ok(!existsSync(f.privateRoot));

  first.child.stdin.end('yes\n');
  const result = await first.closed;
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(f.lock));
  assert.deepEqual(readdirSync(f.project).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  const ledger = join(f.project, 'PROJECT.md');
  const before = readFileSync(ledger, 'utf8');
  assert.ok(before.includes(`Git HEAD: \`${f.old}\``));
  assert.doesNotMatch(before, /新版の目印/);

  const update = f.runNode(f.updater());
  assert.equal(update.status, 0, update.stderr);
  assert.equal(f.head(), latest);
  assert.equal(git(f.repo, 'rev-parse', `${refs}/previous`), f.old);
  assert.equal(git(f.repo, 'rev-parse', `${refs}/updated`), latest);
  assert.equal(readFileSync(ledger, 'utf8'), before);
  assert.ok(!existsSync(f.lock));
});

test('管理 ref の書き込み直前まで別プロセスの初期化と更新を拒否する', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  for (const name of ['PROJECT.md', 'REPOSITORIES.md']) {
    const path = `templates/workspace/${name}`;
    put(f.source, path, `${readFileSync(join(f.source, path), 'utf8')}\n新版の目印\n`);
  }
  const latest = f.publish();
  const preload = join(f.root, 'pause-update.cjs');
  const marker = 'fixture: 管理 ref 待機中';
  writeFileSync(preload, `
    const cp = require('node:child_process');
    const { readSync, writeSync } = require('node:fs');
    const realSpawn = cp.spawnSync;
    cp.spawnSync = (file, args, options) => {
      if (args.includes('update-ref') && args.includes('--stdin')) {
        writeSync(1, ${JSON.stringify(`${marker}\n`)});
        if (readSync(0, Buffer.alloc(1)) !== 1) throw new Error('fixture: 確認入力なし');
      }
      return realSpawn(file, args, options);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const first = startNode(t, f, ['--require', preload, ...f.updater()], marker);
  await first.ready;
  assert.equal(f.head(), latest);
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
  for (const args of [[], ['--dry-run']]) {
    const result = f.runNode(f.initializer(args), `${f.input}yes\n`);
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, busy);
    assert.equal(result.stdout, '');
  }
  for (const args of [[], ['--check']]) {
    const result = f.runNode(f.updater(args));
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, busy);
  }
  assert.equal(f.head(), latest);
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
  assert.ok(!existsSync(f.privateRoot));

  first.child.stdin.end('y');
  const result = await first.closed;
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(f.lock));
  assert.equal(git(f.repo, 'rev-parse', 'main', 'origin/main', `${refs}/previous`, `${refs}/updated`),
    [latest, latest, f.old, latest].join('\n'));
  assert.equal(git(f.repo, 'for-each-ref', `${refs}/rolled-back`), '');
  assert.equal(git(f.repo, 'status', '--porcelain'), '');

  const init = f.runNode(f.initializer(), `${f.input}yes\n`);
  assert.equal(init.status, 0, init.stderr);
  assert.deepEqual(readdirSync(f.project).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  const project = readFileSync(join(f.project, 'PROJECT.md'), 'utf8');
  assert.ok(project.includes(`Git HEAD: \`${latest}\``));
  assert.match(project, /新版の目印/);
  assert.match(readFileSync(join(f.project, 'REPOSITORIES.md'), 'utf8'), /新版の目印/);
  assert.ok(!existsSync(f.lock));
});

async function interruptBeforeManagedRefs(t, f, operation, args) {
  const preload = join(f.root, 'interrupt-update.cjs');
  const marker = 'fixture: Git の移動は成功、管理 ref は未確定';
  writeFileSync(preload, `
    const cp = require('node:child_process');
    const { readSync, writeSync } = require('node:fs');
    const realSpawn = cp.spawnSync;
    let moved = false;
    cp.spawnSync = (file, args, options) => {
      if (moved) {
        writeSync(1, ${JSON.stringify(`${marker}\n`)});
        readSync(0, Buffer.alloc(1));
      }
      const result = realSpawn(file, args, options);
      if (args.includes(${JSON.stringify(operation)}) && result.status === 0) moved = true;
      return result;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const first = startNode(t, f, ['--require', preload, ...f.updater(args)], marker);
  await first.ready;
  assert.ok(first.child.kill('SIGKILL'));
  await first.closed;
  assert.ok(existsSync(f.lock));
}

function assertReadOnlyDiagnosis(f, check) {
  const gitDir = join(f.repo, '.git');
  // HEAD、index、オブジェクト、取得情報、記録、残存ロックまで丸ごと照合する。
  const snapshot = () => ['', ...readdirSync(gitDir, { recursive: true }).sort()].map((path) => {
    const file = join(gitDir, path);
    const stat = statSync(file);
    return [path, stat.mtimeMs, stat.isFile() ? readFileSync(file) : null];
  });
  const worktree = distributionState(f);
  const before = snapshot();
  for (const args of [[], ['--check'], ['--rollback']]) {
    const result = f.runNode(f.updater(args));
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    check(`${result.stdout}\n${result.stderr}`);
    const after = snapshot();
    assert.deepEqual(after.map(([path]) => path), before.map(([path]) => path));
    for (let i = 0; i < before.length; i++) assert.deepEqual(after[i], before[i], `Git 管理領域が変化: ${before[i][0]}`);
    assert.deepEqual(distributionState(f), worktree);
  }
}

function assertNoRecoveryGuess(f) {
  assertReadOnlyDiagnosis(f, (message) => {
    assert.match(message, /中断状態を特定できません/);
    assert.match(message, /docs\/update\.md/);
    assert.doesNotMatch(message, /[0-9a-f]{40,64}/);
  });
}

test('初回 merge 成功直後の強制終了は残存ロックを保持し、確認できた二つの SHA を表示する', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  put(f.source, 'README.md', '二版\n');
  const latest = f.publish();
  await interruptBeforeManagedRefs(t, f, 'merge', []);
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
  renameSync(f.origin, `${f.origin}.offline`);
  assertReadOnlyDiagnosis(f, (message) => {
    assert.match(message, new RegExp(`現行版: ${latest}`));
    assert.match(message, new RegExp(`直前の復旧先: ${f.old}`));
    assert.match(message, /docs\/update\.md/);
  });
  put(f.repo, `.git/${refs}/updated`, '壊れた ref\n');
  assertNoRecoveryGuess(f);
});

test('初回更新で別の祖先を示す中断記録は Git の移動元と照合し、復旧先にしない', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  put(f.source, 'README.md', '二版\n');
  const second = f.publish();
  git(f.repo, 'fetch', 'origin');
  git(f.repo, 'merge', '--ff-only', second);
  put(f.source, 'README.md', '三版\n');
  const third = f.publish();
  await interruptBeforeManagedRefs(t, f, 'merge', []);
  assert.equal(f.head(), third);
  assert.equal(git(f.repo, 'rev-parse', 'ORIG_HEAD'), second);
  const path = join(f.repo, '.git', 'owc-update.json');
  const record = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...record, from: f.old }));
  assertNoRecoveryGuess(f);
});

test('以降の merge は既存の previous でなく今回の移動元を表示し、記録と ref が食い違えば表示しない', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  put(f.source, 'README.md', '二版\n');
  const second = f.publish();
  f.run();
  put(f.source, 'README.md', '三版\n');
  const third = f.publish();
  await interruptBeforeManagedRefs(t, f, 'merge', []);
  renameSync(f.lock, join(f.root, 'held-lock'));
  assertReadOnlyDiagnosis(f, (message) => {
    assert.match(message, new RegExp(`現行版: ${third}`));
    assert.match(message, new RegExp(`直前の復旧先: ${second}`));
    assert.doesNotMatch(message, new RegExp(f.old));
  });
  git(f.repo, 'update-ref', `${refs}/updated`, third);
  assertNoRecoveryGuess(f);
});

for (const [name, setupArgs, interruptedArgs] of [
  ['切り戻し', [], ['--rollback']],
  ['main への復帰', ['--rollback'], []],
]) {
  test(`${name}の switch 成功直後の強制終了を読み取りのみで診断する`, { timeout: 15000 }, async (t) => {
    const f = overlapFixture(t);
    put(f.source, 'README.md', '二版\n');
    const latest = f.publish();
    f.run();
    if (setupArgs.length) {
      f.run(...setupArgs);
      put(f.source, 'README.md', '三版\n');
      f.publish(); // 復帰の移動先は fetch 済みの新版ではなく、まだ merge していない main。
    }
    const from = f.head();
    const to = from === latest ? f.old : latest;
    const managed = git(f.repo, 'for-each-ref', refs);
    await interruptBeforeManagedRefs(t, f, 'switch', interruptedArgs);
    assert.equal(f.head(), to);
    assert.equal(f.branch(), to === latest ? 'main' : '');
    assert.equal(git(f.repo, 'for-each-ref', refs), managed);
    renameSync(f.origin, `${f.origin}.offline`);
    assertReadOnlyDiagnosis(f, (message) => {
      assert.match(message, new RegExp(`現行版: ${to}`));
      assert.match(message, new RegExp(`直前の復旧先: ${from}`));
      assert.match(message, /docs\/update\.md/);
    });
  });
}

test('初期化が強制終了して残したロックは次回の更新・初期化でも削除しない', { timeout: 15000 }, async (t) => {
  const f = overlapFixture(t);
  const first = startNode(t, f, f.initializer(), '非公開ルート（絶対パス');
  await first.ready;
  first.child.kill('SIGKILL');
  await first.closed;
  assert.ok(existsSync(f.lock));
  for (const args of [f.updater(['--check']), f.initializer()]) {
    const result = f.runNode(args, `${f.input}yes\n`);
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, busy);
    assert.ok(existsSync(f.lock));
  }
  assert.ok(!existsSync(f.privateRoot));
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
});

test('初期化の中止・入力エラー・ドライランはロックを解放し台帳を作らない', (t) => {
  const f = overlapFixture(t);
  const canceled = f.runNode(f.initializer(), `${f.input}no\n`);
  assert.equal(canceled.status, 0, canceled.stderr);
  assert.match(canceled.stdout, /中止しました/);
  assert.ok(!existsSync(f.lock));
  const invalid = f.runNode(f.initializer(), '');
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.match(invalid.stderr, /入力が終了/);
  assert.ok(!existsSync(f.lock));
  const preview = f.runNode(f.initializer(['--dry-run']), f.input);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /--- PROJECT\.md ---[\s\S]*--- REPOSITORIES\.md ---[\s\S]*ドライラン/);
  assert.ok(!existsSync(f.lock));
  assert.ok(!existsSync(f.privateRoot));
});

const manualDiff = 'git --no-pager --no-replace-objects diff --no-ext-diff --no-textconv --no-renames';

test('テンプレートの更新・巻き戻し・再更新で旧版から使う個人設定と作業票を保持する', (t) => {
  const f = overlapFixture(t);
  const init = f.runNode(f.initializer(), f.input + 'yes\n');
  assert.equal(init.status, 0, init.stderr);
  assert.deepEqual(readdirSync(f.project).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  put(f.project, 'Tasks/active/Atlas.md', '作業中の架空案件\r\n');
  put(f.privateRoot, 'Backup/SOUL.md', '架空の設定控え\r\n');
  const snapshot = () => readdirSync(f.privateRoot, { recursive: true }).sort().map((name) => {
    const path = join(f.privateRoot, name);
    return [name, statSync(path).isDirectory() ? null : readFileSync(path)];
  });
  const before = snapshot();
  for (const file of ['workspace/PROJECT', 'workspace/REPOSITORIES', 'workspace/TASK', 'bot/SOUL']) {
    put(f.source, `templates/${file}.md`, '新版の架空テンプレート\n');
  }
  put(f.source, 'docs/bot.md', '新版の架空の Bot 運用指示\n');
  const latest = f.publish();
  for (const [args, expected] of [[['--check'], f.old], [[], latest], [['--rollback'], f.old], [[], latest]]) {
    const result = f.runNode(f.updater(args));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.head(), expected);
    const [from, to] = args[0] === '--rollback' ? [latest, f.old] : [f.old, latest];
    assert.ok(result.stdout.split(/\r?\n/).includes(`${manualDiff} ${from} ${to} -- docs/bot.md templates/`));
    assert.deepEqual(snapshot(), before);
  }
});

test('確認はチェックアウトせず、更新と再実行は正確な差分を表示する', (t) => {
  const f = fixture(t);
  put(f.source, 'templates/bot/SOUL.md', '改訂版\n');
  put(f.source, 'templates/bot/Example & Draft.md', '架空の下書き\n');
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
  const diff = f.logs.find((line) => line.startsWith('git '));
  assert.equal(diff, `${manualDiff} ${f.old} ${latest} -- templates/`);
  const patch = git(f.repo, ...diff.split(' ').slice(1));
  assert.match(patch, /templates\/bot\/SOUL\.md/);
  assert.match(patch, /templates\/bot\/Example & Draft\.md/);
  assert.doesNotMatch(patch, /templates\/workspace\/|docs\/|tools\//);
  assert.equal(f.logs.at(-1), `node ./tools/update.mjs --expect ${latest}`);
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  f.run();
  assert.equal(f.head(), latest);
  assert.match(f.logs.at(-1), /変更なし/);
});

test('削除された Bot 運用指示も確認・更新・巻き戻しで実際の差分の向きを案内する', (t) => {
  const f = fixture(t);
  rmSync(join(f.source, 'docs/bot.md'));
  put(f.source, 'docs/update.md', '更新手順\n');
  const latest = f.publish();

  for (const [args, from, to, expected, header] of [
    [['--check'], f.old, latest, f.old, 'deleted file mode'],
    [['--expect', latest], f.old, latest, latest, 'deleted file mode'],
    [['--rollback'], latest, f.old, f.old, 'new file mode'],
  ]) {
    f.logs.length = 0;
    f.run(...args);
    assert.equal(f.head(), expected);
    assert.equal(existsSync(join(f.repo, 'docs/bot.md')), expected === f.old);
    const diff = f.logs.find((line) => line.startsWith('git '));
    assert.equal(diff, `${manualDiff} ${from} ${to} -- docs/bot.md`);
    const patch = git(f.repo, ...diff.split(' ').slice(1));
    assert.ok(patch.includes(header));
    assert.doesNotMatch(patch, /docs\/update\.md|templates\//);
    assert.match(f.logs.join('\n'), /配布版の切り替え後、.*必要な箇所だけ手動で反映.*自動上書きは行いません/);
  }
});

test('ロック導入前の版へもオフラインで一度だけ巻き戻し、次回更新で main に復帰する', (t) => {
  const f = fixture(t, { oldMissing: [lockModule] });
  put(f.source, lockModule);
  put(f.source, 'README.md', '改訂版\n');
  const latest = f.publish();
  f.run();
  const offlineOrigin = `${f.origin}.offline`;
  renameSync(f.origin, offlineOrigin);
  f.run('--rollback');
  assert.equal(f.head(), f.old);
  assert.equal(f.branch(), '');
  assert.ok(!existsSync(join(f.repo, lockModule)));
  assert.equal(git(f.repo, 'rev-parse', 'main'), latest);
  assert.throws(() => f.run('--rollback'), /巻き戻し/);
  renameSync(offlineOrigin, f.origin);
  f.run('--check');
  assert.equal(f.head(), f.old);
  assert.equal(f.branch(), '');
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  assert.ok(existsSync(join(f.repo, lockModule)));
});

test('取得期限で Git と子孫を停止し、巻き戻し状態を保って再試行できる', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  f.publish();
  f.run();
  f.run('--rollback');
  put(f.source, 'README.md', '三版\n');
  const latest = f.publish();
  const state = () => [f.head(), f.branch(), git(f.repo, 'for-each-ref', refs, 'refs/heads/main', 'refs/remotes/origin/main')];
  const before = state();
  const bin = join(f.root, 'bin');
  const ready = join(f.root, 'pids');
  const script = join(f.root, 'fetch.cjs');
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  put(bin, 'git', `#!/bin/sh
for arg do
  if [ "$arg" = fetch ]; then exec "$FIXTURE_NODE" "$FIXTURE_FETCH"; fi
done
exec "$FIXTURE_GIT" "$@"
`);
  chmodSync(join(bin, 'git'), 0o755);
  put(f.root, 'fetch.cjs', `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
if (process.argv[2] === 'grandchild') {
  writeFileSync(process.env.FIXTURE_READY, process.ppid + ' ' + process.pid);
  process.on('SIGTERM', () => {});
  setTimeout(() => {}, 6000);
} else {
  console.error('架空の生ログ', process.cwd());
  spawn(process.execPath, [__filename, 'grandchild'], { stdio: 'ignore' }).unref();
  process.on('SIGTERM', () => {});
  setTimeout(() => process.exit(1), 4500);
}
`);
  const env = { PATH: `${bin}:${process.env.PATH}`, FIXTURE_NODE: process.execPath, FIXTURE_FETCH: script,
    FIXTURE_GIT: realGit, FIXTURE_READY: ready };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  const pids = () => readFileSync(ready, 'utf8').split(' ').map(Number);
  const running = (pid) => {
    try {
      process.kill(pid, 0);
      // Linux のコンテナでは PID 1 が停止済みの孤児をすぐ回収しないことがある。
      const stat = `/proc/${pid}/stat`;
      return process.platform !== 'linux' || (existsSync(stat) && !/\) Z /.test(readFileSync(stat, 'utf8')));
    } catch (error) {
      if (['ESRCH', 'ENOENT'].includes(error.code)) return false;
      throw error;
    }
  };
  Object.assign(process.env, env);
  const start = performance.now();
  try {
    assert.throws(() => runUpdate([], { cwd: f.repo, repoUrl: f.origin, fetchTimeoutMs: 1500, output: assert.fail }), (error) => {
      assert.match(error.message, /タイムアウト.*再試行/);
      assert.doesNotMatch(error.message, /架空の生ログ|配布 更新-/);
      return true;
    });
    assert.ok(performance.now() - start < 4000, '取得の自然終了より先に戻る');
    for (const pid of pids()) assert.equal(running(pid), false, 'Git と子プロセスは終了済み');
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (existsSync(ready)) for (const pid of pids()) if (running(pid)) process.kill(pid, 'SIGKILL');
  }
  assert.deepEqual(state(), before);
  f.run();
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
});

test('取得失敗は生ログや配布先を出さず、接続回復後の再試行を案内する', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const latest = f.publish();
  const offline = `${f.origin}.offline`;
  renameSync(f.origin, offline);
  assert.throws(() => f.run('--check'), (error) => {
    assert.match(error.message, /取得に失敗.*接続.*再試行/);
    assert.doesNotMatch(error.message, /タイムアウト|配布 更新-|origin\.git|fatal:/);
    return true;
  });
  assert.deepEqual(f.logs, []);
  assert.equal(f.head(), f.old);
  assert.equal(git(f.repo, 'rev-parse', 'origin/main'), f.old);
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
  renameSync(offline, f.origin);
  f.run();
  assert.equal(f.head(), latest);
});

test('未対応設定は通信失敗とは区別し、取得前に拒否する', (t) => {
  const f = fixture(t);
  git(f.repo, 'config', 'remote.origin.proxy', 'fixture-private-value');
  assert.throws(() => f.run(), (error) => {
    assert.match(error.message, /未対応のローカル Git 設定/);
    assert.doesNotMatch(error.message, /fixture-private-value|再試行/);
    return true;
  });
  assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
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
  copyFileSync(fileURLToPath(new URL(`../${lockModule}`, import.meta.url)), join(f.repo, lockModule));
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
  const noSystem = process.env.GIT_CONFIG_NOSYSTEM;
  process.env.GIT_CONFIG_SYSTEM = cfg;
  process.env.GIT_CONFIG_NOSYSTEM = '0'; // 架空の system.cfg だけを有効にする。
  try {
    rmSync(f.repo, { recursive: true });
    git(f.root, '-c', 'core.autocrlf=true', 'clone', f.origin, f.repo);
    const file = join(f.repo, 'README.md');
    assert.match(readFileSync(file, 'utf8'), /\r\n$/);
    utimesSync(file, 100, 100);
    f.run('--check');
    assert.deepEqual(f.logs, ['変更なし。', `node ./tools/update.mjs --expect ${f.old}`]);
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_SYSTEM;
    else process.env.GIT_CONFIG_SYSTEM = before;
    if (noSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = noSystem;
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

test('通常の文書更新は追加確認が不要で、表示した完全 SHA を指定して更新できる', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const latest = f.publish();
  f.run('--check');
  const line = f.logs.at(-1);
  assert.equal(line, `node ./tools/update.mjs --expect ${latest}`);
  assert.doesNotMatch(f.logs.join('\n'), /^git |手動で反映/m);
  f.logs.length = 0;
  f.run(...line.split(' ').slice(2));
  assert.doesNotMatch(f.logs.join('\n'), /^git |手動で反映/m);
  assert.equal(f.head(), latest);
  assert.equal(f.branch(), 'main');
  assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), '二版\n');
});

function pinnedUpdateState(f) {
  return [...distributionState(f), readFileSync(join(f.repo, 'README.md'), 'utf8')];
}

test('確認後に main が進んだら拒否し、再確認した版なら更新できる', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const second = f.publish();
  f.run('--check');
  const before = pinnedUpdateState(f);
  put(f.source, 'README.md', '三版\n');
  const third = f.publish();
  const logCount = f.logs.length;
  assert.throws(() => f.run('--expect', second), /一致しません.*--check/);
  assert.equal(git(f.repo, 'rev-parse', 'FETCH_HEAD'), third);
  assert.deepEqual(pinnedUpdateState(f), before);
  assert.equal(f.logs.length, logCount);
  f.run('--check');
  assert.equal(f.logs.at(-1), `node ./tools/update.mjs --expect ${third}`);
  f.run('--expect', third);
  assert.equal(f.head(), third);
  assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), '三版\n');
});

test('配布元 main が巻き戻された場合も、版不一致を先に知らせて切り戻し状態を保持する', (t) => {
  const f = fixture(t);
  put(f.source, 'README.md', '二版\n');
  const second = f.publish();
  f.run();
  f.run('--rollback');
  f.run('--check');
  const before = pinnedUpdateState(f);
  git(f.origin, 'update-ref', 'refs/heads/main', f.old);
  assert.throws(() => f.run('--expect', second), /一致しません.*--check/);
  assert.deepEqual(pinnedUpdateState(f), before);
  assert.throws(() => f.run('--expect', f.old), /早送りできない/);
  assert.deepEqual(pinnedUpdateState(f), before);
  git(f.origin, 'update-ref', 'refs/heads/main', second);
  f.run('--check');
  f.run('--expect', second);
  assert.equal(f.head(), second);
  assert.equal(f.branch(), 'main');
  assert.equal(git(f.repo, 'for-each-ref', refs), '');
});

test('--expect の短縮・不正 SHA と混在引数は取得前に拒否する', (t) => {
  const f = fixture(t);
  for (const args of [
    ['--expect'], ['--expect', f.old.slice(0, 12)], ['--expect', `${f.old.slice(1)}g`],
    ['--expect', `${f.old}\n`], ['--expect', 'A'.repeat(40)], ['--expect', 'HEAD'], [`--expect=${f.old}`],
    ['--expect', f.old, '--check'], ['--rollback', '--expect', f.old],
    ['--expect', f.old, '--expect', f.old], ['--help', '--expect', f.old],
  ]) {
    assert.throws(() => f.run(...args), /引数が不正/);
    assert.ok(!existsSync(join(f.repo, '.git', 'FETCH_HEAD')));
  }
  assert.equal(f.head(), f.old);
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

test('SQLite の対話設定と配布更新は同時実行せず、中止後にロックを解放する', {timeout:15000}, async t=>{
  const f=overlapFixture(t);
  f.env.OWC_HOME=f.privateRoot;
  const setup=[join(f.repo,'tools/workspace.mjs'),'setup'];
  const first=startNode(t,f,setup,'製品名');
  await first.ready;
  try {
    assert.ok(existsSync(f.lock));
    for (const args of [[],['--check'],['--rollback']]) {
      const attempt=f.runNode(f.updater(args));
      assert.equal(attempt.status,1);
      assert.match(attempt.stderr,busy);
    }
    const second=f.runNode(setup,'Atlas\nvendor/model\nyes\n');
    assert.equal(second.status,1);
    assert.match(second.stderr,busy);
    assert.ok(!existsSync(f.privateRoot));
  } finally { first.child.stdin.end('\n'); }
  assert.equal((await first.closed).status,0);
  assert.ok(!existsSync(f.lock));
  assert.equal(f.runNode(setup,'Atlas\nvendor/model\nyes\n').status,0);
  assert.ok(existsSync(join(f.privateRoot,'workspace.db')));
  assert.ok(!existsSync(f.lock));
  assert.equal(f.runNode(f.updater(['--check'])).status,0);
});
