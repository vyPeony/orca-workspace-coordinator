import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const source = fileURLToPath(new URL('../', import.meta.url));
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
};
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), '-C', cwd, ...args], {
  env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'owc-init-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const privateRoot = join(root, '非公開 領域');
  const repo = join(root, '架空 Repo');
  mkdirSync(privateRoot);
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '--initial-branch=topic');
  return { root, privateRoot, repo };
}

function run({ root, privateRoot, repo }, { cli = join(source, 'tools', 'init.mjs'), args = [], env = {}, input = [privateRoot, '架空製品', 'vendor/model-1', repo, '', 'yes', ''].join('\n') } = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root, env: { ...process.env, ...env, HOME: root, USERPROFILE: root }, input, encoding: 'utf8', timeout: 10000,
  });
}

const rows = (md) => md.split('\n').filter((line) => line.startsWith('|')).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

function zipCopy(parent) {
  const distribution = join(parent, '別の 配布物');
  for (const file of ['tools/init.mjs', 'dist/init.mjs', 'templates/workspace/PROJECT.md', 'templates/workspace/REPOSITORIES.md']) {
    cpSync(join(source, file), join(distribution, file));
  }
  return distribution;
}

function seedCommit(repo) {
  const tree = git(repo, 'mktree');
  const commit = git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit-tree', tree, '-m', 'fixture');
  git(repo, 'update-ref', 'HEAD', commit);
  return commit;
}

test('日本語で2枚だけ作成し、ZIP は親 Git ではなく内容指紋を記録する', (t) => {
  const f = fixture(t);
  const parent = join(f.root, 'parent');
  mkdirSync(parent);
  git(parent, 'init', '--quiet');
  seedCommit(parent);
  const distribution = zipCopy(parent);
  // Even a parent whose core.worktree is set to the ZIP directory is not the distribution's own Git root.
  git(parent, 'config', '--local', 'core.worktree', distribution);
  const result = run(f, { cli: join(distribution, 'tools', 'init.mjs') });
  assert.equal(result.status, 0, result.stderr);
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  assert.deepEqual(readdirSync(dest).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  const project = readFileSync(join(dest, 'PROJECT.md'), 'utf8');
  const template = readFileSync(join(distribution, 'templates/workspace/PROJECT.md'), 'utf8');
  assert.equal(project.slice(project.indexOf('\n- repo')), template.slice(template.indexOf('\n- repo')));
  assert.deepEqual(rows(project).slice(2).map(([, value]) => value), [
    '`架空製品`', `\`${f.privateRoot}\``, `\`${dest}\``, '`vendor/model-1`', '必須', '`架空 Repo`', '上記以外のリポジトリ、Workspace、製品',
    rows(project)[9][1], '未適用', '対象外',
  ]);
  assert.match(rows(project)[9][1], /内容指紋.*SHA-256.*[a-f0-9]{64}/);
  const repos = readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8');
  assert.match(repos, /セレクターは Orca が返した値/);
  assert.deepEqual(rows(repos).slice(2), [['未確認', '未確認', '`架空 Repo`', `\`${f.repo}\``, '未確認', 'local', '未確認', '未確認', '未確認']]);
  assert.match(result.stdout, /プレビュー[\s\S]*yes[\s\S]*作成しました/);
});

const answers = (f, overrides = {}) => {
  const { privateRoot = f.privateRoot, id = '架空製品', model = 'vendor/model-1', repos = [f.repo], confirm = 'yes' } = overrides;
  return [privateRoot, id, model, ...repos, '', confirm, ''].join('\n');
};

const orcaPlatform = ['linux', 'win32'].includes(process.platform);

function orcaFixture(f) {
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  if (process.platform === 'win32') cpSync(process.execPath, join(bin, 'orca.exe'));
  else symlinkSync(process.execPath, join(bin, 'orca-ide'));
  const preload = join(f.root, 'orca-fixture.cjs');
  const calls = join(f.root, 'orca-calls');
  writeFileSync(preload, `
    const { appendFileSync, writeSync } = require('node:fs');
    const { basename } = require('node:path');
    const args = process.argv.slice(1);
    if (basename(args[0]) !== 'init.mjs') {
      args[0] = basename(args[0]);
      appendFileSync(process.env.OWC_TEST_CALLS, JSON.stringify(args) + '\\n');
      if (process.env.OWC_TEST_HANG) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
      const response = process.env.OWC_TEST_RESPONSES
        ? JSON.parse(process.env.OWC_TEST_RESPONSES)[args[3]] : process.env.OWC_TEST_RESPONSE;
      writeSync(1, process.env.OWC_TEST_FLOOD ? 'x'.repeat(2 * 1024 * 1024) : response);
      writeSync(2, '非公開の生出力');
      process.exit(process.env.OWC_TEST_EXIT ? 1 : 0);
    }
  `);
  return { calls, bin, env: { PATH: `${bin}${delimiter}${process.env.PATH}`, NODE_OPTIONS: `--require="${preload}"`, OWC_TEST_CALLS: calls } };
}

function orcaWorktree(path, overrides = {}) {
  return {
    id: `fixture-repo::${path}`, repoId: 'fixture-repo', path, isArchived: false, isBare: false,
    address: { environment: 'local', worktree: 'identity:wt2:local:YWJj-ZGVm_0123' }, ...overrides,
  };
}

test('--orca は指定パスだけを照会し、repo ID と正確なセレクターだけを転記する', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const alias = join(f.root, 'Repo alias');
  symlinkSync(f.repo, alias, 'junction');
  const worktree = orcaWorktree(f.repo);
  const env = { ...fake.env, OWC_TEST_RESPONSE: JSON.stringify({ ok: true, result: { worktree, workspaceId: 'ignore-this' } }) };
  const input = answers(f, { repos: [alias] });
  const dryRun = run(f, { input, env, args: ['--orca', '--dry-run'] });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /`fixture-repo` \| 未確認 \|[^\n]+\| 未確認 \| local \| `identity:wt2:local:YWJj-ZGVm_0123` \|/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
  const result = run(f, { input, env, args: ['--orca'] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /fixture-repo.*identity:wt2:local:/);
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  const saved = rows(readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8'))[2];
  assert.deepEqual(saved.slice(0, 7), ['`fixture-repo`', '未確認', '`架空 Repo`', `\`${f.repo}\``, '未確認', 'local', `\`${worktree.address.worktree}\``]);
  assert.deepEqual(readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse),
    Array.from({ length: 2 }, () => ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json']));
  assert.doesNotMatch(dryRun.stdout + dryRun.stderr + result.stdout + result.stderr, /非公開の生出力|ignore-this|fixture-repo::/);
  const offline = run(f, { input: answers(f, { id: 'Offline' }), env, args: ['--dry-run'] });
  assert.equal(offline.status, 0, offline.stderr);
  assert.equal(readFileSync(fake.calls, 'utf8').trim().split('\n').length, 2);
});

test('--orca は不一致や不正な応答で止まり、生出力を表示しない', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const valid = orcaWorktree(f.repo);
  const response = (worktree) => JSON.stringify({ ok: true, result: { worktree } });
  for (const bad of [
    { OWC_TEST_RESPONSE: '非公開の生出力' },
    { OWC_TEST_EXIT: '1', OWC_TEST_RESPONSE: response(valid) },
    { OWC_TEST_FLOOD: '1' },
    { OWC_TEST_HANG: '1' },
    { OWC_TEST_RESPONSE: JSON.stringify({ ok: false, result: { worktree: valid } }) },
    { OWC_TEST_RESPONSE: JSON.stringify({ ok: true, error: '非公開の生出力', result: { worktree: valid } }) },
    ...[
      { path: join(f.repo, 'elsewhere') }, { repoId: '' }, { repoId: 'unsafe|field' }, { isArchived: true }, { isBare: true },
      { address: { ...valid.address, environment: 'remote' } }, { address: { ...valid.address, worktree: 'path:example' } },
      { address: { ...valid.address, worktree: 'identity:wt2:local:' } }, { address: { ...valid.address, worktree: 'identity:wt2:local:...' } },
    ].map((override) => ({ OWC_TEST_RESPONSE: response({ ...valid, ...override }) })),
  ]) {
    const result = run(f, { env: { ...fake.env, ...bad }, args: ['--orca'] });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--orca を外して/);
    assert.doesNotMatch(result.stderr + result.stdout, /非公開の生出力|プレビュー|yes と入力/);
    assert.deepEqual(readdirSync(f.privateRoot), []);
  }
});

test('--orca は別々のパスでも repo ID またはセレクターの重複を拒否する', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const second = join(f.root, 'Second');
  mkdirSync(second);
  git(second, 'init', '--quiet');
  for (const duplicate of ['repo', 'selector']) {
    const firstWorktree = orcaWorktree(f.repo);
    const secondWorktree = orcaWorktree(second, {
      repoId: duplicate === 'repo' ? firstWorktree.repoId : 'second-repo',
      address: { environment: 'local', worktree: duplicate === 'selector' ? firstWorktree.address.worktree : 'identity:wt2:local:c2Vjb25k' },
    });
    const responses = Object.fromEntries([firstWorktree, secondWorktree].map((worktree) =>
      [`path:${worktree.path}`, JSON.stringify({ ok: true, result: { worktree } })]));
    const result = run(f, {
      input: answers(f, { repos: [f.repo, second] }), args: ['--orca'],
      env: { ...fake.env, OWC_TEST_RESPONSES: JSON.stringify(responses) },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--orca を外して/);
    assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
  }
  assert.deepEqual(readFileSync(fake.calls, 'utf8').trim().split('\n').map((line) => JSON.parse(line)[3]),
    [`path:${f.repo}`, `path:${second}`, `path:${f.repo}`, `path:${second}`]);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--orca は PATH のシェルラッパーを実行しない', { skip: process.platform !== 'linux' }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const wrapper = join(fake.bin, 'orca-ide');
  const gitBinary = process.env.PATH.split(delimiter).map((dir) => resolve(dir, 'git')).find((path) => {
    try { accessSync(path, constants.X_OK); return true; } catch { return false; }
  });
  assert.ok(gitBinary, 'Git fixture requires an executable on PATH');
  symlinkSync(gitBinary, join(fake.bin, 'git'));
  rmSync(wrapper);
  writeFileSync(wrapper, '#!/bin/sh\necho called > "$OWC_TEST_CALLS"\n', { mode: 0o700 });
  const result = run(f, { args: ['--orca'], env: { ...fake.env, PATH: fake.bin } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /orca-ide.*ラッパー.*--orca を外して/);
  assert.throws(() => readFileSync(fake.calls), { code: 'ENOENT' });
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('Linux の --orca-cli は明示したシェバン付きランチャーを使う', { skip: process.platform !== 'linux' }, (t) => {
  const f = fixture(t);
  const bin = join(f.root, 'Orca fixtures');
  const launcher = join(bin, 'orca-ide');
  const calls = join(f.root, 'explicit-calls');
  mkdirSync(bin);
  writeFileSync(launcher, '#!/bin/sh\nprintf "%s\\n" "$@" > "$OWC_TEST_CALLS"\nprintf "%s\\n" "$OWC_TEST_RESPONSE"\n', { mode: 0o700 });
  const response = JSON.stringify({ ok: true, result: { worktree: orcaWorktree(f.repo) } });
  const result = run(f, {
    args: ['--orca-cli', launcher, '--dry-run', '--orca'],
    env: { OWC_TEST_CALLS: calls, OWC_TEST_RESPONSE: response },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /`fixture-repo`.*`identity:wt2:local:YWJj-ZGVm_0123`/);
  assert.deepEqual(readFileSync(calls, 'utf8').trimEnd().split('\n'), ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json']);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--orca-cli は誤った引数や実行ファイルをプロンプトの前に拒否する', (t) => {
  const f = fixture(t);
  const bin = join(f.root, 'install');
  const launcher = join(bin, 'orca-ide');
  const cwdLauncher = join(f.root, 'orca-ide');
  const wrong = join(bin, 'other');
  const notExecutable = join(bin, 'noexec', 'orca-ide');
  mkdirSync(bin);
  mkdirSync(join(bin, 'noexec'));
  for (const path of [launcher, cwdLauncher, wrong]) writeFileSync(path, '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  writeFileSync(notExecutable, '#!/bin/sh\nexit 99\n', { mode: 0o600 });
  const base = ['--orca', '--orca-cli'];
  const invalid = [
    ['--orca-cli', launcher], base, [...base, '--dry-run'], [...base, 'install/orca-ide'],
    [...base, cwdLauncher], [...base, wrong], [...base, notExecutable], [...base, join(bin, 'absent', 'orca-ide')],
    [...base, launcher, '--orca-cli', launcher], [...base, launcher, '--orca'],
    [...base, launcher, '--unknown'], [...base, launcher, '--dry-run', '--dry-run'],
  ];
  if (process.platform !== 'linux') invalid.push([...base, launcher]);
  for (const args of invalid) {
    const result = run(f, { args, input: '' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /引数|--orca-cli/);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('空欄はホーム直下の OWC-Private を選び、yes の後だけ作成する', (t) => {
  const f = fixture(t);
  const defaultRoot = join(f.root, 'OWC-Private');
  const before = readdirSync(f.root);
  for (const args of [[], ['--dry-run']]) {
    const preview = run(f, { args, input: answers(f, { privateRoot: '', confirm: 'no' }) });
    assert.equal(preview.status, 0, preview.stderr);
    assert.ok(preview.stdout.split('\n')[0].includes(defaultRoot));
    assert.deepEqual(readdirSync(f.root), before);
  }
  for (const id of ['First', 'Second']) {
    const result = run(f, { input: answers(f, { privateRoot: '', id }) });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readdirSync(join(defaultRoot, 'Projects', id)).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  }
});

test('プレビューだけでは書かず、拒否・EOF でも非公開ルートは空のまま', (t) => {
  const f = fixture(t);
  const dry = run(f, { args: ['--dry-run'], input: answers(f, { confirm: '' }) });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /プレビュー[\s\S]*ドライラン/);
  assert.doesNotMatch(dry.stdout, /yes と入力/);
  const no = run(f, { input: answers(f, { confirm: 'no' }) });
  assert.equal(no.status, 0, no.stderr);
  assert.match(no.stdout, /中止しました/);
  for (const input of ['', `${f.privateRoot}\n`, answers(f).split('yes')[0]]) {
    const early = run(f, { input });
    assert.notEqual(early.status, 0);
    assert.match(early.stderr, /入力が終了/);
  }
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('二重引用符で囲った絶対パスを貼り付け、未作成の末尾フォルダを選べる', (t) => {
  const f = fixture(t);
  const privateRoot = join(f.root, '新しい 領域');
  const result = run(f, { input: answers(f, { privateRoot: `"${privateRoot}"`, repos: [`"${f.repo}"`] }) });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(join(privateRoot, 'Projects', '架空製品')).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
});

test('通常は要約だけ、ドライランは2枚の全文を表示する', (t) => {
  const f = fixture(t);
  const normal = run(f, { input: answers(f, { confirm: 'no' }) });
  const dryRun = run(f, { args: ['--dry-run'] });
  assert.equal(normal.status, 0, normal.stderr);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  for (const text of [join(f.privateRoot, 'Projects', '架空製品'), 'PROJECT.md', 'REPOSITORIES.md', 'vendor/model-1', f.repo]) {
    assert.ok(normal.stdout.slice(normal.stdout.indexOf('プレビュー:')).includes(text));
  }
  assert.doesNotMatch(normal.stdout, /\n# |\n\| /);
  assert.match(dryRun.stdout, /--- PROJECT\.md ---[\s\S]+\n\| [\s\S]+--- REPOSITORIES\.md ---[\s\S]+\n\| /);
});

test('--help は入力せずに使い方を表示する', (t) => {
  const f = fixture(t);
  const result = run(f, { args: ['--help'], input: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /使い方: node tools\/init\.mjs.*--dry-run/);
  assert.match(result.stdout, /--orca.*ローカル Orca/);
  assert.match(result.stdout, /--orca-cli.*絶対パス/);
  assert.doesNotMatch(result.stdout, /絶対パス）:/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('危険な製品 ID、モデル ID、パスを確認前に拒否する', (t) => {
  const f = fixture(t);
  const unsafe = join(f.root, 'unsafe`name');
  mkdirSync(unsafe);
  git(unsafe, 'init', '--quiet');
  for (const overrides of [
    ...['.', '..', 'Atlas.', '../other', 'CON.txt', 'lpt¹', 'CoM1 .txt', 'X\\Y', '製品|追加', '.git', '製品\u001b', '製品\t'].map((id) => ({ id })),
    ...['AUTO', 'default', '未確認', 'example-model-id', 'provider/auto', 'vendor/placeholder', 'foo`bar', 'foo\u200bbar', '<モデル ID>'].map((model) => ({ model })),
    { privateRoot: 'relative' }, { privateRoot: unsafe }, { repos: [unsafe] },
  ]) {
    const result = run(f, { input: answers(f, overrides) });
    assert.notEqual(result.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
  }
  assert.deepEqual(readdirSync(f.privateRoot), []);
  assert.deepEqual(readdirSync(unsafe), ['.git']);
});

test('非公開ルート、配布物、リポジトリの重なりと Git 作業ツリー内への作成を拒否する', (t) => {
  const f = fixture(t);
  const unlisted = join(f.root, 'unlisted');
  mkdirSync(join(unlisted, 'inner'), { recursive: true });
  git(unlisted, 'init', '--quiet');
  const nested = join(f.privateRoot, 'nested');
  mkdirSync(nested);
  git(nested, 'init', '--quiet');
  const distribution = zipCopy(f.root);
  mkdirSync(join(distribution, 'isolated'));
  for (const overrides of [
    { privateRoot: join(unlisted, 'inner') }, { privateRoot: join(unlisted, '.git', 'objects') },
    { privateRoot: f.root }, { repos: [nested] }, { privateRoot: join(distribution, 'isolated') },
    { privateRoot: unlisted }, { privateRoot: join(unlisted, 'new') },
    { privateRoot: join(f.root, 'missing', 'new') }, { repos: [f.repo, f.repo] }, { repos: [] },
  ]) {
    const result = run(f, { cli: join(distribution, 'tools', 'init.mjs'), input: answers(f, overrides) });
    assert.notEqual(result.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
  }
  assert.deepEqual(readdirSync(f.privateRoot), ['nested']);
  assert.deepEqual(readdirSync(unlisted).sort(), ['.git', 'inner']);
});

test('シンボリックリンク経由の重なり・重複と既存の製品ディレクトリを拒否する', (t) => {
  const f = fixture(t);
  const alias = join(f.root, 'alias');
  symlinkSync(f.repo, alias, 'junction');
  const duplicate = run(f, { input: answers(f, { repos: [f.repo, alias] }) });
  assert.notEqual(duplicate.status, 0);
  assert.doesNotMatch(duplicate.stdout, /プレビュー|yes と入力/);
  const projects = join(f.privateRoot, 'Projects');
  symlinkSync(alias, projects, 'junction');
  const overlap = run(f);
  assert.notEqual(overlap.status, 0);
  assert.doesNotMatch(overlap.stdout, /プレビュー|yes と入力/);
  assert.deepEqual(readdirSync(f.repo), ['.git']);
  rmSync(projects);
  const existing = join(projects, '架空製品');
  mkdirSync(existing, { recursive: true });
  writeFileSync(join(existing, 'PROJECT.md'), '保存済み\n');
  const retry = run(f);
  assert.notEqual(retry.status, 0);
  assert.doesNotMatch(retry.stdout, /プレビュー|yes と入力/);
  assert.doesNotMatch(retry.stdout, /Worker モデル ID:/);
  assert.ok(retry.stderr.includes(existing));
  assert.match(retry.stderr, /既存の台帳.*別の製品 ID/);
  assert.deepEqual(readdirSync(existing), ['PROJECT.md']);
  assert.equal(readFileSync(join(existing, 'PROJECT.md'), 'utf8'), '保存済み\n');
});

test('非公開ルートの親がリンクなら、末尾が未作成でも拒否する', (t) => {
  const f = fixture(t);
  const alias = join(f.root, 'alias');
  symlinkSync(f.privateRoot, alias, 'junction');
  const result = run(f, { input: answers(f, { privateRoot: join(alias, 'new') }) });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /リンクではない/);
  assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('配布物自身の HEAD と、ローカル origin/HEAD で照合できたベースだけを記録する', (t) => {
  const f = fixture(t);
  const distribution = zipCopy(f.root);
  git(distribution, 'init', '--quiet');
  const revision = seedCommit(distribution);
  const commit = seedCommit(f.repo);
  git(f.repo, 'update-ref', 'refs/remotes/origin/trunk', commit);
  git(f.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  const second = join(f.root, 'Second');
  mkdirSync(second);
  git(second, 'init', '--quiet', '--initial-branch=topic');
  seedCommit(second);
  git(second, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/missing');
  const config = readFileSync(join(f.repo, '.git', 'config'));
  const result = run(f, { cli: join(distribution, 'tools', 'init.mjs'), input: answers(f, { repos: [f.repo, second] }) });
  assert.equal(result.status, 0, result.stderr);
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  const project = rows(readFileSync(join(dest, 'PROJECT.md'), 'utf8'));
  const repos = rows(readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8'));
  assert.equal(project[7][1], '`架空 Repo`、`Second`');
  assert.equal(project[9][1], `Git HEAD: \`${revision}\``);
  assert.deepEqual(repos.slice(2).map((row) => row[7]), ['`trunk`', '未確認']);
  assert.deepEqual(readFileSync(join(f.repo, '.git', 'config')), config);
  assert.equal(git(f.repo, 'symbolic-ref', 'HEAD'), 'refs/heads/topic');
  assert.deepEqual(readdirSync(f.repo), ['.git']);
});

test('パスの違う同一リポジトリの Worktree を重複登録しない', (t) => {
  const f = fixture(t);
  seedCommit(f.repo);
  const worktree = join(f.root, '別 Worktree');
  git(f.repo, 'worktree', 'add', '--quiet', '--detach', worktree);
  const result = run(f, { input: answers(f, { repos: [f.repo, worktree] }) });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

async function swapBeforeConfirmation(t, f, input, swap) {
  const child = spawn(process.execPath, [join(source, 'tools', 'init.mjs')], {
    cwd: f.root, env: { ...process.env, HOME: f.root, USERPROFILE: f.root },
  });
  t.after(() => child.kill());
  let output = '';
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
    if (!child.stdin.writableEnded && output.includes('yes と入力')) {
      swap();
      child.stdin.end('yes\n');
    }
  });
  child.stdin.write(input.slice(0, -'yes\n'.length));
  const [status] = await once(child, 'close');
  assert.match(output, /プレビュー[\s\S]*yes と入力/);
  assert.notEqual(status, 0);
  return errors;
}

test('プレビューを待ち、確認前に同じ場所の Projects が交換されていたら書かない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const projects = join(f.privateRoot, 'Projects');
  const old = join(f.privateRoot, 'Original');
  mkdirSync(projects);
  const errors = await swapBeforeConfirmation(t, f, answers(f), () => {
    renameSync(projects, old);
    mkdirSync(projects);
  });
  assert.match(errors, /保存先が変わった/);
  assert.deepEqual(readdirSync(projects), []);
  assert.deepEqual(readdirSync(old), []);
});

test('新規ルートの親が確認前にリンクに交換されたら元の親にも書かない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const old = join(f.root, 'Original');
  const input = answers(f, { privateRoot: join(f.privateRoot, 'new') });
  const errors = await swapBeforeConfirmation(t, f, input, () => {
    renameSync(f.privateRoot, old);
    symlinkSync(old, f.privateRoot, 'junction');
  });
  assert.match(errors, /リンクではない/);
  assert.deepEqual(readdirSync(old), []);
});
