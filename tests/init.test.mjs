import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { accessSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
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

function run({ root, privateRoot, repo }, { cli = join(source, 'tools', 'init.mjs'), args = [], env = {}, timeout = 10000, input = [privateRoot, '架空製品', 'vendor/model-1', repo, '', 'yes', ''].join('\n') } = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: root, env: { ...process.env, ...env, HOME: root, USERPROFILE: root }, input, encoding: 'utf8', timeout,
  });
}

const rows = (md) => md.split('\n').filter((line) => line.startsWith('|')).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

function zipCopy(parent) {
  const distribution = join(parent, '別の 配布物');
  for (const file of ['tools/init.mjs', 'tools/distribution-lock.mjs', 'tools/runtime.cjs', 'tools/git-prerequisite.mjs', 'dist/init.mjs', 'dist/catalog.mjs',
    'tools/repositories.mjs', 'dist/repositories.mjs',
    'templates/workspace/PROJECT.md', 'templates/workspace/REPOSITORIES.md']) {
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

test('ZIP の内容指紋は dist/catalog.mjs だけの変更でも変わる', (t) => {
  const f = fixture(t);
  const distribution = zipCopy(f.root);
  const preview = () => {
    const result = run(f, { cli: join(distribution, 'tools', 'init.mjs'), args: ['--dry-run'] });
    assert.equal(result.status, 0, result.stderr);
    const fingerprint = result.stdout.match(/内容指紋.*SHA-256.*([a-f0-9]{64})/)?.[1];
    assert.ok(fingerprint);
    return fingerprint;
  };
  const original = preview();
  const catalog = join(distribution, 'dist/catalog.mjs');
  writeFileSync(catalog, `${readFileSync(catalog, 'utf8')}\n// ZIP fixture\n`);
  assert.notEqual(preview(), original);
});

const answers = (f, overrides = {}) => {
  const { privateRoot = f.privateRoot, id = '架空製品', model = 'vendor/model-1', repos = [f.repo], confirm = 'yes' } = overrides;
  return [privateRoot, id, model, ...repos, '', confirm, ''].join('\n');
};

test('--menu の空行はオフライン手入力を既定にし、yes で台帳を作る', (t) => {
  const f = fixture(t);
  const result = run(f, { args: ['--menu'], input: `\n${answers(f)}` });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1\. オフライン手入力（既定）[\s\S]*非公開ルート[\s\S]*台帳2枚を作成しました/);
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  assert.deepEqual(readdirSync(dest).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  assert.deepEqual(rows(readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8'))[2].slice(0, 2), ['未確認', '未確認']);
});

test('--menu の番号 2 は台帳の全文を表示するだけで保存しない', (t) => {
  const f = fixture(t);
  const result = run(f, { args: ['--menu'], input: `2\n${answers(f)}` });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--- PROJECT\.md ---[\s\S]*--- REPOSITORIES\.md ---[\s\S]*ドライラン/);
  assert.doesNotMatch(result.stdout, /yes と入力/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--menu の終了・不正な番号・EOF は台帳入力に進まない', (t) => {
  const f = fixture(t);
  const stopped = run(f, { args: ['--menu'], input: `0\n${answers(f)}` });
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.doesNotMatch(stopped.stdout, /^非公開ルート/m);
  assert.match(stopped.stdout, /^  6\..*\n  7\./m);
  for (const [input, message] of [['', /入力が終了/], ['01\n', /半角数字/], ['8\n', /半角数字/], ['& nope\n', /半角数字/]]) {
    const result = run(f, { args: ['--menu'], input });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stdout, /非公開ルート/);
  }
  const incompatible = run(f, { args: ['--menu', '--orca'], input: '' });
  assert.equal(incompatible.status, 1);
  assert.equal(incompatible.stdout, '');
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

function interceptSecondWrite(f, action, { cli } = {}) {
  const preload = join(f.root, 'intercept-write.cjs');
  writeFileSync(preload, `
    const fs = require('node:fs');
    const { basename, join } = require('node:path');
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, data, options) => {
      if (basename(path) !== 'REPOSITORIES.md') return write(path, data, options);
      ${action}
    };
    require('node:module').syncBuiltinESMExports();
  `);
  return run(f, { cli, env: { NODE_OPTIONS: `--require="${preload}"`, OWC_TEST_PROJECTS: join(f.privateRoot, 'Projects') } });
}

test('2枚目の部分書き込みで強制終了しても、同じ製品 ID で再実行できる', (t) => {
  const f = fixture(t);
  // 強制終了時の配布 Clone のロック保持は更新側で別に検証する。
  const cli = join(zipCopy(f.root), 'tools', 'init.mjs');
  const projects = join(f.privateRoot, 'Projects');
  const dest = join(projects, '架空製品');
  const interrupted = interceptSecondWrite(f, `
    write(path, data.slice(0, 12), options);
    process.exit(85);
  `, { cli });
  assert.equal(interrupted.status, 85, interrupted.stderr);
  assert.doesNotMatch(interrupted.stdout, /作成しました/);

  const [pending, ...others] = readdirSync(projects);
  assert.ok(pending);
  assert.deepEqual(others, []);
  const pendingDir = join(projects, pending);
  const project = readFileSync(join(pendingDir, 'PROJECT.md'), 'utf8');
  const partial = readFileSync(join(pendingDir, 'REPOSITORIES.md'), 'utf8');
  assert.equal(partial.length, 12);

  const retry = run(f, { cli });
  assert.equal(retry.status, 0, retry.stderr);
  assert.notEqual(pendingDir, dest);
  assert.deepEqual(readdirSync(dest).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  assert.equal(readFileSync(join(dest, 'PROJECT.md'), 'utf8'), project);
  const repositories = readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8');
  assert.ok(repositories.startsWith(partial));
  assert.match(repositories, /架空 Repo/);
  assert.equal(readFileSync(join(pendingDir, 'REPOSITORIES.md'), 'utf8'), partial);
});

test('準備中に別の処理が作った片方だけの台帳を上書き・補完しない', (t) => {
  const f = fixture(t);
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  const result = interceptSecondWrite(f, `
    write(path, data, options);
    const dest = join(process.env.OWC_TEST_PROJECTS, '架空製品');
    fs.mkdirSync(dest);
    write(join(dest, 'REPOSITORIES.md'), '個人編集');
  `);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /既存の台帳.*別の製品 ID/);
  assert.doesNotMatch(result.stdout, /作成しました/);
  assert.deepEqual(readdirSync(dest), ['REPOSITORIES.md']);
  assert.equal(readFileSync(join(dest, 'REPOSITORIES.md'), 'utf8'), '個人編集');
});

test('公開直前の不在確認後に別の処理が作った空の製品フォルダを置き換えない', { skip: !['linux', 'win32'].includes(process.platform) }, (t) => {
  const f = fixture(t);
  const projects = join(f.privateRoot, 'Projects');
  const dest = join(projects, '架空製品');
  const preload = join(f.root, 'intercept-publication.cjs');
  writeFileSync(preload, `
    const fs = require('node:fs');
    const { spawnSync } = require('node:child_process');
    const lstat = fs.lstatSync;
    fs.lstatSync = (path, ...args) => {
      try {
        return lstat(path, ...args);
      } catch (error) {
        if (path === '架空製品' && error.code === 'ENOENT') {
          const competitor = spawnSync(process.execPath, ['-e', 'require("node:fs").mkdirSync(process.argv[1]);', path]);
          if (competitor.status !== 0) throw new Error('Fixture could not create competing directory');
          fs.writeFileSync('../competing-inode', String(lstat(path, { bigint: true }).ino));
        }
        throw error;
      }
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const result = run(f, { env: { NODE_OPTIONS: `--require="${preload}"` } });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /上書き・統合はしません/);
  assert.doesNotMatch(result.stdout, /作成しました/);
  assert.deepEqual(readdirSync(dest), []);
  assert.equal(String(lstatSync(dest, { bigint: true }).ino), readFileSync(join(f.privateRoot, 'competing-inode'), 'utf8'));
  const [pending] = readdirSync(projects).filter((name) => name.startsWith('.owc-init-'));
  assert.deepEqual(readdirSync(join(projects, pending)).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
});

test('準備中に Projects が交換されたら元の親にも新しい親にも公開しない', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const projects = join(f.privateRoot, 'Projects');
  const old = join(f.privateRoot, 'Projects-original');
  const result = interceptSecondWrite(f, `
    write(path, data, options);
    const projects = process.env.OWC_TEST_PROJECTS;
    fs.renameSync(projects, projects + '-original');
    fs.mkdirSync(projects);
  `);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /保存先が変わった/);
  assert.deepEqual(readdirSync(projects), []);
  const [pending, ...others] = readdirSync(old);
  assert.notEqual(pending, '架空製品');
  assert.deepEqual(others, []);
  assert.deepEqual(readdirSync(join(old, pending)).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
});

const orcaPlatform = ['linux', 'win32'].includes(process.platform);

function orcaFixture(f) {
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  if (process.platform === 'win32') cpSync(process.execPath, join(bin, 'orca.exe'));
  else symlinkSync(process.execPath, join(bin, 'orca-ide'));
  const preload = join(f.root, 'orca-fixture.cjs');
  const calls = join(f.root, 'orca-calls');
  writeFileSync(preload, `
    const { appendFileSync, readFileSync, writeSync } = require('node:fs');
    const { basename } = require('node:path');
    const args = process.argv.slice(1);
    if (basename(args[0]) !== 'init.mjs') {
      args[0] = basename(args[0]);
      appendFileSync(process.env.OWC_TEST_CALLS, JSON.stringify(args) + '\\n');
      if (process.env.OWC_TEST_HANG) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
      const response = process.env.OWC_TEST_RESPONSE_FILE ? readFileSync(process.env.OWC_TEST_RESPONSE_FILE, 'utf8') : process.env.OWC_TEST_RESPONSES
        ? JSON.parse(process.env.OWC_TEST_RESPONSES)[args[0] === 'agent' ? args[5] : args[3]] : process.env.OWC_TEST_RESPONSE;
      writeSync(1, process.env.OWC_TEST_FLOOD ? 'x'.repeat(2 * 1024 * 1024) : response);
      writeSync(2, '非公開の生出力');
      process.exit(process.env.OWC_TEST_EXIT || args[5] === process.env.OWC_TEST_FAILED_SELECTOR && args[0] === 'agent' ? 1 : 0);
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

function modelSelectionFixture(t, agent = 'copilot') {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const second = join(f.root, 'Second');
  mkdirSync(second);
  git(second, 'init', '--quiet');
  const worktrees = [orcaWorktree(f.repo), orcaWorktree(second, {
    repoId: 'second-repo', address: { environment: 'local', worktree: 'identity:wt2:local:c2Vjb25k' },
  })];
  const selectors = worktrees.map((worktree) => worktree.address.worktree);
  const showCalls = worktrees.map(({ path }) => ['worktree', 'show', '--worktree', `path:${path}`, '--json']);
  const modelCalls = selectors.map((selector) => ['agent', 'models', '--agent', agent, '--worktree', selector, '--json']);
  const catalog = (ids) => ({ ok: true, result: {
    agent, origin: 'probe', models: ids.map((id) => ({ id, efforts: [], label: '非公開の応答ラベル' })),
  } });
  const responses = Object.fromEntries(worktrees.map((worktree) => [`path:${worktree.path}`, JSON.stringify({ ok: true, result: { worktree } })]));
  const input = (...tail) => [f.privateRoot, '架空製品', f.repo, second, '', ...tail, ''].join('\n');
  const select = (catalogs, input, { args = ['--orca', '--select-model', agent], overrides, env } = {}) => run(f, {
    args, input, env: { ...fake.env, ...env, OWC_TEST_RESPONSES: JSON.stringify({ ...responses, ...overrides,
      ...Object.fromEntries(catalogs.map((value, index) => [selectors[index], typeof value === 'string' ? value : JSON.stringify(value)])),
    }) },
  });
  const calls = () => readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse);
  return { f, fake, selectors, showCalls, modelCalls, catalog, input, select, calls };
}

test('--menu の終了は Git 未導入でも利用できる', (t) => {
  const f = fixture(t);
  const result = run(f, { args: ['--menu'], input: '0\n', env: { PATH: f.root } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /0\. 終了/);
  assert.doesNotMatch(result.stdout, /非公開ルート|Git：/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--menu の台帳操作は Git 未導入なら台帳入力前に止まる', (t) => {
  const f = fixture(t);
  for (const choice of ['', '1', '2', '4', '5', '6', '7']) {
    const result = run(f, { args: ['--menu'], input: `${choice}\n`, env: { PATH: f.root } });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /番号（半角数字、空行で 1）/);
    assert.match(result.stderr, /Git：未検出.*2\.50\.0/);
    assert.doesNotMatch(result.stdout, /非公開ルート|モデル一覧の照会先/);
  }
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--menu の診断は Git 未導入でも既存 doctor の結果とオフライン再開方法を表示する', (t) => {
  const f = fixture(t);
  const result = run(f, { args: ['--menu'], input: '3\n', env: { PATH: f.root } });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /診断[\s\S]*CLI のバージョン[\s\S]*導入済み Skill[\s\S]*Git：未検出[\s\S]*Orca：CLI をインストール/);
  assert.match(result.stderr, /再開するには.*1.*オフライン手入力/);
  assert.doesNotMatch(result.stdout, /非公開ルート/);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--menu の番号 4 はモデル手入力後に指定した Git ルートだけを照合し、yes で保存する', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const worktree = orcaWorktree(process.platform === 'win32' ? f.repo.replaceAll('\\', '/') : f.repo);
  const show = ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json'];
  const env = { ...fake.env, OWC_TEST_RESPONSES: JSON.stringify({
    [show[3]]: JSON.stringify({ ok: true, result: { worktree } }),
  }) };
  const calls = () => readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse);

  const declined = run(f, { args: ['--menu'], env, input: `4\n${answers(f, { confirm: 'no' })}` });
  assert.equal(declined.status, 0, declined.stderr);
  assert.deepEqual(readdirSync(f.privateRoot), []);
  assert.deepEqual(calls(), [show]);
  writeFileSync(fake.calls, '');

  const accepted = run(f, { args: ['--menu'], env, input: `4\n${answers(f)}` });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /Worker モデル ID:\n[\s\S]*worktree show[\s\S]*yes と入力[\s\S]*台帳2枚を作成しました/);
  assert.doesNotMatch(accepted.stdout + accepted.stderr, /非公開の生出力/);
  assert.deepEqual(calls(), [show, show]);
  const destination = join(f.privateRoot, 'Projects', '架空製品');
  assert.match(readFileSync(join(destination, 'PROJECT.md'), 'utf8'), /workerModelId.*`vendor\/model-1`/);
  const [repo] = rows(readFileSync(join(destination, 'REPOSITORIES.md'), 'utf8')).slice(2);
  assert.deepEqual([repo[0], repo[6]], [`\`${worktree.repoId}\``, `\`${worktree.address.worktree}\``]);
});

test('--menu の番号 4 と 5 は Orca 未導入なら保存せず、番号 1 で再開できる', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const orcaName = process.platform === 'win32' ? 'orca.exe' : 'orca-ide';
  const env = { PATH: process.env.PATH.split(delimiter)
    .filter((dir) => !existsSync(join(dir.trim().replace(/^"|"$/g, ''), orcaName))).join(delimiter) };
  const withModelSelection = [f.privateRoot, '架空製品', f.repo, '', '1', 'yes', ''].join('\n');
  for (const input of [`4\n${answers(f)}`, `5\n1\n${withModelSelection}`]) {
    const result = run(f, { args: ['--menu'], env, input });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /信頼できる PATH に実行可能な orca/);
    assert.match(result.stderr, /再開するには.*1.*オフライン手入力/);
    assert.doesNotMatch(result.stdout, /^プレビュー:|yes と入力/m);
    assert.deepEqual(readdirSync(f.privateRoot), []);
  }
  const offline = run(f, { args: ['--menu'], env, input: `1\n${answers(f)}` });
  assert.equal(offline.status, 0, offline.stderr);
  const [repo] = rows(readFileSync(join(f.privateRoot, 'Projects', '架空製品', 'REPOSITORIES.md'), 'utf8')).slice(2);
  assert.deepEqual([repo[0], repo[6]], ['未確認', '未確認']);
});

test('--menu の番号 4 は登録照合に失敗しても生の応答を出さず、オフライン再開を案内する', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const result = run(f, { args: ['--menu'], input: `4\n${answers(f)}`, env: { ...fake.env, OWC_TEST_RESPONSE: '非公開の応答ラベル' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ローカル Git ルートを照合できません/);
  assert.match(result.stderr, /再開するには.*1.*オフライン手入力/);
  assert.doesNotMatch(result.stdout + result.stderr, /非公開の(?:生出力|応答ラベル)|^プレビュー:|yes と入力/m);
  assert.deepEqual(JSON.parse(readFileSync(fake.calls, 'utf8')), ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json']);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--menu の番号 5 は指定した Agent と Git ルートに限って照会する', { skip: !orcaPlatform }, (t) => {
  for (const [number, agent] of [['1', 'copilot'], ['2', 'codex']]) {
    const s = modelSelectionFixture(t, agent);
    const listing = s.catalog(['vendor/model-a']);
    const result = s.select([listing, listing], `5\n${number}\n${s.input('1', 'yes')}`, { args: ['--menu'] });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(s.calls(), [...s.showCalls, ...s.modelCalls, ...s.showCalls]);
    assert.match(result.stdout, new RegExp(`worktree show.*agent models --agent ${agent}`));
    assert.doesNotMatch(result.stdout, /Worker モデル ID:\n/);
    const project = readFileSync(join(s.f.privateRoot, 'Projects', '架空製品', 'PROJECT.md'), 'utf8');
    assert.match(project, /workerModelId.*`vendor\/model-a`/);
  }
});

test('--menu のオフライン経路や Agent の未確定では Orca を呼ばない', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  for (const [input, status] of [[`1\n${answers(f, { confirm: 'no' })}`, 0], [`2\n${answers(f)}`, 0],
    ['0\n', 0], ['', 1], ['6\n1\n', 1], ['4\n', 1], ['5\n', 1], ['5\n\n', 1], ['5\n1 & echo not-an-agent\n', 1]]) {
    const result = run(f, { args: ['--menu'], env: fake.env, input });
    assert.equal(result.status, status, result.stderr);
    assert.throws(() => readFileSync(fake.calls), { code: 'ENOENT' });
  }
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('--select-model は照合後に単体照会し、先頭一覧順の共通 ID を番号で保存する', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  const result = s.select([
    s.catalog(['first-only', 'vendor/model-z', 'vendor/auto', 'vendor/model-a', 'unsafe|id']),
    s.catalog(['vendor/model-a', 'vendor/auto', 'vendor/model-z', 'unsafe|id', 'second-only']),
  ], s.input('2', 'yes'));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(s.calls(), [...s.showCalls, ...s.modelCalls, ...s.showCalls]);
  assert.deepEqual(result.stdout.match(/^\s*[12]\. vendor\/model-\w$/gm)?.map((line) => line.trim()), ['1. vendor/model-z', '2. vendor/model-a']);
  assert.doesNotMatch(result.stdout + result.stderr, /first-only|second-only|vendor\/auto|unsafe\|id|非公開の(?:生出力|応答ラベル)/);
  const project = readFileSync(join(s.f.privateRoot, 'Projects', '架空製品', 'PROJECT.md'), 'utf8');
  assert.equal(rows(project).find(([label]) => label.startsWith('`workerModelId`'))[1], '`vendor/model-a`');
});

test('--select-model codex はドライランで選択結果だけをプレビューする', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t, 'codex');
  const listing = s.catalog(['vendor/model-a']);
  const result = s.select([listing, listing], s.input('1'), { args: ['--select-model', 'codex', '--dry-run', '--orca'] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(s.calls(), [...s.showCalls, ...s.modelCalls]);
  assert.match(result.stdout, /workerModelId.*`vendor\/model-a`/);
  assert.doesNotMatch(result.stdout, /Worker モデル ID:\n|yes と入力/);
  assert.deepEqual(readdirSync(s.f.privateRoot), []);
});

test('--select-model は不正な番号や EOF で候補を確定せずに停止する', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  const listing = s.catalog(['vendor/model-a']);
  const inputs = ['', '0', '2', '-1', '+1', '01', '1.0', '1e0', '0x1', '１', ' 1', '1 ', '9007199254740993', 'vendor/model-a'];
  for (const input of [...inputs.map((value) => s.input(value, 'yes')), s.input()]) {
    const result = s.select([listing, listing], input);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /半角数字|入力が終了/);
    assert.match(result.stdout, /1\. vendor\/model-a/);
    assert.doesNotMatch(result.stdout, /プレビュー|yes と入力/);
    assert.deepEqual(readdirSync(s.f.privateRoot), []);
  }
});

test('--select-model は後続の照会失敗で先行候補も生の応答も表示しない', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  const listing = s.catalog(['private-fixture-model']);
  const failure = '非公開の失敗詳細';
  const badCatalogs = [
    failure, { ...listing, ok: false, error: failure }, { ...listing, errors: [failure] },
    { ...listing, result: [listing.result] },
    ...[{ agent: 'codex' }, { unavailable: true }, { listingInProgress: true }, { waitExpired: true },
      { error: failure }, { models: [{ id: 'private-fixture-model' }] },
      { models: [...listing.result.models, ...listing.result.models] },
    ].map((fields) => ({ ...listing, result: { ...listing.result, ...fields } })),
  ];
  for (const [catalog, options] of [...badCatalogs.map((bad) => [bad, undefined]),
    [listing, { env: { OWC_TEST_FAILED_SELECTOR: s.selectors[1] } }],
  ]) {
    const result = s.select([listing, catalog], s.input('1', 'yes'), options);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /モデル一覧を確認できません/);
    assert.doesNotMatch(result.stdout + result.stderr, /private-fixture-model|非公開の(?:生出力|応答ラベル|失敗詳細)|番号|プレビュー|yes と入力/);
    assert.deepEqual(readdirSync(s.f.privateRoot), []);
  }
  assert.deepEqual(s.calls(), Array.from({ length: badCatalogs.length + 1 }, () => [...s.showCalls, ...s.modelCalls]).flat());
});

test('--select-model は共通する有効な候補がなければ保存しない', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  const result = s.select([s.catalog(['first-only', 'auto']), s.catalog(['second-only', 'auto'])], s.input('1', 'yes'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /共通する有効なモデル ID がありません/);
  assert.doesNotMatch(result.stdout, /first-only|second-only|auto|番号|プレビュー|yes と入力/);
  assert.deepEqual(s.calls(), [...s.showCalls, ...s.modelCalls]);
  assert.deepEqual(readdirSync(s.f.privateRoot), []);
});

test('--select-model は全 Git ルートの Orca 照合に成功するまでモデル一覧を照会しない', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  const result = s.select([], s.input('1', 'yes'), { overrides: { [s.showCalls[1][3]]: '非公開の失敗詳細' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ローカル Git ルートを照合できません/);
  assert.doesNotMatch(result.stdout + result.stderr, /非公開の失敗詳細|番号|プレビュー|yes と入力/);
  assert.deepEqual(s.calls(), s.showCalls);
  assert.deepEqual(readdirSync(s.f.privateRoot), []);
});

test('--select-model は --orca の欠落・Agent の不足や不正・重複を入力前に拒否する', { skip: !orcaPlatform }, (t) => {
  const s = modelSelectionFixture(t);
  for (const args of [
    ['--select-model', 'copilot'], ['--orca', '--select-model'], ['--orca', '--select-model', 'COPILOT'],
    ['--orca', '--select-model', '--dry-run'], ['--orca', '--select-model', 'copilot', '--select-model', 'codex'],
  ]) {
    const result = s.select([], '', { args });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--select-model|重複した引数/);
    assert.equal(result.stdout, '');
  }
  assert.throws(s.calls, { code: 'ENOENT' });
  assert.deepEqual(readdirSync(s.f.privateRoot), []);
});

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
  const calls = () => readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse);
  const show = ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json'];
  assert.deepEqual(calls(), [show, show, show]);
  assert.doesNotMatch(dryRun.stdout + dryRun.stderr + result.stdout + result.stderr, /非公開の生出力|ignore-this|fixture-repo::/);
  const cancel = run(f, { input: answers(f, { id: 'Cancel', confirm: 'no' }), env, args: ['--orca'] });
  assert.equal(cancel.status, 0, cancel.stderr);
  assert.match(cancel.stdout, /中止しました/);
  assert.deepEqual(calls(), [show, show, show, show]);
  const offline = run(f, { input: answers(f, { id: 'Offline' }), env });
  assert.equal(offline.status, 0, offline.stderr);
  assert.deepEqual(calls(), [show, show, show, show]);
});

test('Windows の Orca 照合はローカルドライブ絶対パスの区切り文字の差だけを許す', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const cli = join(zipCopy(f.root), 'tools', 'init.mjs');
  const executable = join(fake.bin, process.platform === 'win32' ? 'orca.exe' : 'orca-ide');
  // Windows の Git やファイルシステムを模倣せず、使い捨ての ZIP コピーで --help の直後に実処理を呼ぶ。
  writeFileSync(cli, `${readFileSync(cli, 'utf8')}
    const executable = realpath(${JSON.stringify(executable)});
    Object.defineProperty(process, 'platform', { value: process.env.OWC_TEST_PLATFORM });
    try {
      const repository = { path: process.env.OWC_TEST_PATH };
      const orca = { path: executable, identity: orcaExecutableIdentity(executable) };
      checkOrcaRepositories([repository], orca);
      checkOrcaRepositories([repository], orca, true);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  `);
  const repo = String.raw`C:\Atlas\Client`;
  const exercise = (path, reported, platform = 'win32') => run(f, { cli, args: ['--help'], env: {
    ...fake.env, OWC_TEST_PLATFORM: platform, OWC_TEST_PATH: path,
    OWC_TEST_RESPONSE: JSON.stringify({ ok: true, result: { worktree: orcaWorktree(reported) } }),
  } });
  for (const reported of ['C:/Atlas/Client', String.raw`C:/Atlas\Client`]) {
    const result = exercise(repo, reported);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
  }
  for (const [path, reported, platform] of [
    ...['D:/Atlas/Client', 'c:/Atlas/Client', 'C:/atlas/Client', 'C:/Atlas/Server', 'C:/Atlas//Client',
      'C:/Atlas/./Client', 'C:/Atlas/Other/../Client', 'C:/Atlas/Client/', 'C:/Atlas/Client ',
      'C:Atlas/Client', '//?/C:/Atlas/Client', null].map((reported) => [repo, reported]),
    [String.raw`\\host\share\Client`, '//host/share/Client'],
    [String.raw`\Atlas\Client`, '/Atlas/Client'],
    [String.raw`C:Atlas\Client`, 'C:Atlas/Client'],
    [repo, 'C:/Atlas/Client', 'linux'],
    [String.raw`/atlas/client\literal`, '/atlas/client/literal', 'linux'],
  ]) {
    const result = exercise(path, reported, platform);
    assert.equal(result.status, 1, JSON.stringify({ path, reported, platform }));
    assert.match(result.stderr, /ローカル Git ルートを照合できません/);
  }
});

test('--orca は不一致や不正な応答で止まり、生出力を表示しない', { skip: !orcaPlatform }, (t) => {
  const f = fixture(t);
  const fake = orcaFixture(f);
  const valid = orcaWorktree(f.repo);
  const response = (worktree) => JSON.stringify({ ok: true, result: { worktree } });
  for (const [reason, bad] of [
    ['照会・解析失敗', { OWC_TEST_RESPONSE: '非公開の生出力' }],
    ['照会・解析失敗', { OWC_TEST_EXIT: '1', OWC_TEST_RESPONSE: response(valid) }],
    ['照会・解析失敗', { OWC_TEST_FLOOD: '1' }],
    ['照会・解析失敗', { OWC_TEST_HANG: '1' }],
    ['応答不正', { OWC_TEST_RESPONSE: JSON.stringify({ ok: false, result: { worktree: valid } }) }],
    ['応答不正', { OWC_TEST_RESPONSE: JSON.stringify({ ok: true, error: '非公開の生出力', result: { worktree: valid } }) }],
    ...[
      ['パス不一致', { path: join(f.repo, 'elsewhere') }], ['識別子不正', { repoId: '' }], ['識別子不正', { repoId: 'unsafe|field' }],
      ['状態不一致', { isArchived: true }], ['状態不一致', { isBare: true }],
      ['環境不一致', { address: { ...valid.address, environment: 'remote' } }],
      ...['path:example', 'identity:wt2:local:', 'identity:wt2:local:...'].map((worktree) =>
        ['識別子不正', { address: { ...valid.address, worktree } }]),
    ].map(([reason, override]) => [reason, { OWC_TEST_RESPONSE: response({ ...valid, ...override }) }]),
  ]) {
    const result = run(f, { env: { ...fake.env, ...bad }, args: ['--orca'] });
    assert.notEqual(result.status, 0);
    assert.equal(result.stderr.trim(), `初期化できません: Orca で指定のローカル Git ルートを照合できませんでした（${reason}）。登録先を確認するか、--orca を外して再実行してください。`);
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
    assert.match(result.stderr, /（識別子重複）/);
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
  assert.match(result.stdout, /--select-model.*copilot.*codex/);
  assert.match(result.stdout, /--menu は初回案内/);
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

async function swapBeforeConfirmation(t, f, input, swap, { cli = join(source, 'tools', 'init.mjs'), args = [], env = {} } = {}) {
  const child = spawn(process.execPath, [cli, ...args], {
    cwd: f.root, env: { ...process.env, ...env, HOME: f.root, USERPROFILE: f.root },
  });
  t.after(() => child.kill());
  let output = '';
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
  const confirmation = new Promise((ready) => {
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      if (output.includes('yes と入力')) ready();
    });
  });
  const closed = once(child, 'close');
  child.stdin.write(input.slice(0, -'yes\n'.length));
  const early = await Promise.race([confirmation, closed]);
  assert.equal(early, undefined, errors);
  swap();
  child.stdin.end('yes\n');
  const [status] = await closed;
  assert.match(output, /プレビュー[\s\S]*yes と入力/);
  assert.equal(status, 1, errors);
  return errors;
}

const gitChanged = /Git.*(?:変わった|再確認できなかった).*再実行.*確認/;
const orcaChanged = /Orca.*(?:変わった|再確認できなかった).*再実行.*確認/;

function bulkFixture(t, count = 3) {
  const f = fixture(t);
  const parent = join(f.root, '製品 の Git');
  mkdirSync(parent);
  const repos = Array.from({ length: count }, (_, index) => {
    const path = join(parent, `${String(index + 1).padStart(2, '0')} 架空`);
    mkdirSync(path);
    git(path, 'init', '--quiet');
    return path;
  });
  const fake = orcaFixture(f);
  const worktrees = repos.map((path, index) => orcaWorktree(path, {
    repoId: `repo-${index}`, address: { environment: 'local', worktree: `identity:wt2:local:fixture_${index}` },
  }));
  const show = repos.map((path) => ['worktree', 'show', '--worktree', `path:${path}`, '--json']);
  const env = { ...fake.env, OWC_TEST_RESPONSES: JSON.stringify(Object.fromEntries(worktrees.map((worktree) =>
    [`path:${worktree.path}`, JSON.stringify({ ok: true, result: { worktree } })]))) };
  const input = (...tail) => ['6', f.privateRoot, '架空製品', `"${parent}"`, ...tail, ''].join('\n');
  const calls = () => existsSync(fake.calls) ? readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse) : [];
  const dest = join(f.privateRoot, 'Projects', '架空製品');
  return { f, parent, repos, fake, worktrees, show, env, input, calls, dest };
}

test('メニュー 6 は親直下の独立 Git だけを表示し、新規台帳には明示した番号だけ保存する', { skip: !orcaPlatform }, (t) => {
  const b = bulkFixture(t);
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  const nested = join(b.parent, '通常フォルダ', '孫 Repo');
  mkdirSync(nested, { recursive: true });
  git(nested, 'init', '--quiet');
  git(b.parent, 'init', '--quiet', '--bare', join(b.parent, 'Bare Repo'));
  symlinkSync(b.repos[0], join(b.parent, '別名 リンク'), 'junction');
  seedCommit(b.repos[0]);
  git(b.repos[0], 'worktree', 'add', '--quiet', '--detach', join(b.parent, '連携 Worktree'));
  git(b.parent, 'init', '--quiet', `--separate-git-dir=${join(b.f.root, '分離管理')}`, join(b.parent, '分離 Repo'));
  const result = run(b.f, { cli, args: ['--menu'], env: b.env, input: b.input('3, 1', 'vendor/model-1', 'yes') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1\. .*01 架空[\s\S]*2\. .*02 架空[\s\S]*3\. .*03 架空/);
  assert.doesNotMatch(result.stdout, /孫 Repo|Bare Repo|別名 リンク|連携 Worktree|分離 Repo/);
  assert.match(result.stdout, /他製品.*台帳.*active.*ローカル[\s\S]*worktree show/);
  assert.match(result.stdout, /プレビュー[\s\S]*本人専用.*同期.*yes と入力/);
  assert.deepEqual(b.calls(), [b.show[0], b.show[2], b.show[0], b.show[2]]);
  assert.deepEqual(rows(readFileSync(join(b.dest, 'REPOSITORIES.md'), 'utf8')).slice(2).map((row) => row[0]), ['`repo-0`', '`repo-2`']);
});

function bulkPlanFixture(b) {
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  mkdirSync(b.dest, { recursive: true });
  const ledger = join(b.dest, 'REPOSITORIES.md');
  writeFileSync(ledger, '保存済み\n');
  // This adapter tests the front end's hand-off while the storage implementation is tested separately.
  writeFileSync(join(dirname(cli), 'repositories.mjs'), `
    import { appendFileSync, readFileSync } from 'node:fs';
    import { join } from 'node:path';
    const file = (root, project) => join(root, 'Projects', project, 'REPOSITORIES.md');
    function plan(options, line) {
      return { lines: [line], changed: true, before: readFileSync(file(options.root, options.project), 'utf8') };
    }
    function save(kind, options, preview) {
      const target = file(options.root, options.project);
      if (readFileSync(target, 'utf8') !== preview.before) throw new Error('台帳が変更されました。');
      appendFileSync(target, JSON.stringify([kind, options.project, options.repositories?.map(({ path, name, repoId, selector, base }) =>
        ({ path, name, repoId, selector, base }))]) + '\\n');
    }
    export const planBulk = (options) => plan(options, '差分: 行を追加');
    export const saveBulk = (options, preview) => save('追加', options, preview);
    export const planRestore = (options) => plan(options, '差分: 直近の追加を取り消す');
    export const saveRestore = (options, preview) => save('復旧', options, preview);
  `);
  return { cli, ledger };
}

test('メニュー 6 の既存製品はモデルを聞かずローカル照合を予告し、明示した all を保存に渡す', { skip: !orcaPlatform }, (t) => {
  const b = bulkFixture(t);
  const { cli, ledger } = bulkPlanFixture(b);
  const result = run(b.f, { cli, args: ['--menu'], env: b.env, input: b.input('all', 'yes') });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /他製品.*台帳.*active.*ローカル[\s\S]*worktree show[\s\S]*差分: 行を追加[\s\S]*本人専用.*同期.*yes と入力/);
  assert.doesNotMatch(result.stdout, /^Worker モデル ID:/m);
  assert.deepEqual(b.calls(), [...b.show, ...b.show]);
  const [before, transaction] = readFileSync(ledger, 'utf8').trimEnd().split('\n');
  assert.equal(before, '保存済み');
  assert.deepEqual(JSON.parse(transaction), ['追加', '架空製品', b.worktrees.map(({ path, repoId, address }, i) => ({
    path, repoId, name: `0${i + 1} 架空`, selector: address.worktree,
  }))]);
});

test('メニュー 6 は番号の重複・範囲外・空行・EOF で選択せず、Orca も呼ばない', { skip: !orcaPlatform }, (t) => {
  const b = bulkFixture(t);
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  for (const [input, status] of [[b.input('1, 1'), 1], [b.input('4'), 1], [b.input(''), 0], [b.input(), 1]]) {
    const result = run(b.f, { cli, args: ['--menu'], env: b.env, input });
    assert.equal(result.status, status, result.stderr);
    assert.match(result.stdout, /対象を all/);
    assert.doesNotMatch(result.stdout, /^Worker モデル ID:|^プレビュー:/m);
    assert.deepEqual(b.calls(), []);
    assert.deepEqual(readdirSync(b.f.privateRoot), []);
  }
});

test('メニュー 6 は区別できない Git フォルダ名を候補として提示しない', { skip: process.platform !== 'linux' }, (t) => {
  const b = bulkFixture(t);
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  for (const suffix of ['Ｇit Repo', 'git repo']) git(b.parent, 'init', '--quiet', join(b.parent, suffix));
  const result = run(b.f, { cli, args: ['--menu'], env: b.env, input: b.input('all', 'vendor/model-1', 'yes') });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /一意に区別できない/);
  assert.doesNotMatch(result.stdout, /Ｇit Repo|git repo|対象を all|^プレビュー:/m);
  assert.deepEqual(b.calls(), []);
  assert.deepEqual(readdirSync(b.f.privateRoot), []);
});

test('メニュー 6 の既存追加は確認後に Orca ID が変わるとストレージの保存に進まない', { skip: !orcaPlatform, timeout: 5000 }, async (t) => {
  const b = bulkFixture(t);
  const { cli, ledger } = bulkPlanFixture(b);
  const responseFile = join(b.f.root, 'bulk-orca-response');
  const respond = (worktree) => writeFileSync(responseFile, JSON.stringify({ ok: true, result: { worktree } }));
  respond(b.worktrees[0]);
  const error = await swapBeforeConfirmation(t, b.f, b.input('1', 'yes'), () => {
    respond({ ...b.worktrees[0], repoId: 'changed-id' });
  }, { cli, args: ['--menu'], env: { ...b.env, OWC_TEST_RESPONSE_FILE: responseFile } });
  assert.match(error, orcaChanged);
  assert.deepEqual(b.calls(), [b.show[0], b.show[0]]);
  assert.equal(readFileSync(ledger, 'utf8'), '保存済み\n');
});

test('メニュー 6 で新規の差分表示中に同じ製品が作られたら上書きも既存追加への切替もしない', { skip: !orcaPlatform, timeout: 5000 }, async (t) => {
  const b = bulkFixture(t);
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  const ledger = join(b.dest, 'REPOSITORIES.md');
  const error = await swapBeforeConfirmation(t, b.f, b.input('1', 'vendor/model-1', 'yes'), () => {
    mkdirSync(b.dest, { recursive: true });
    writeFileSync(ledger, '別の操作で作成\n');
  }, { cli, args: ['--menu'], env: b.env });
  assert.match(error, /既に存在します|保存先が変わった/);
  assert.equal(readFileSync(ledger, 'utf8'), '別の操作で作成\n');
  assert.deepEqual(readdirSync(b.dest), ['REPOSITORIES.md']);
});

test('メニュー 6 の新規は生成台帳を他製品と照合し、プレビュー後に照合結果が変わると書かない', { skip: !orcaPlatform, timeout: 5000 }, async (t) => {
  const b = bulkFixture(t);
  const cli = join(zipCopy(b.f.root), 'tools', 'init.mjs');
  const catalog = join(b.f.root, 'catalog-fixture');
  const env = { ...b.env, OWC_TEST_CATALOG: catalog, OWC_TEST_PRIVATE: b.f.privateRoot };
  writeFileSync(join(dirname(cli), 'repositories.mjs'), `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    export function checkNewBulk({ root, project, documents, repositories }) {
      assert.equal(root, process.env.OWC_TEST_PRIVATE);
      assert.equal(project, '架空製品');
      assert.equal(repositories.length, 1);
      assert.equal(repositories[0].repoId, 'repo-0');
      assert.ok(documents[0].includes('vendor/model-1'));
      assert.ok(documents[1].includes(repositories[0].selector));
      const current = readFileSync(process.env.OWC_TEST_CATALOG, 'utf8');
      if (current === '重複') throw new Error('別製品と重複しています。');
      return { catalog: Buffer.from(current) };
    }
  `);
  const input = b.input('1', 'vendor/model-1', 'yes');
  writeFileSync(catalog, '重複');
  const rejected = run(b.f, { cli, args: ['--menu'], env, input });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /別製品と重複/);
  assert.doesNotMatch(rejected.stdout, /^プレビュー:|yes と入力/m);
  assert.deepEqual(readdirSync(b.f.privateRoot), []);

  writeFileSync(catalog, '確認前');
  const error = await swapBeforeConfirmation(t, b.f, input, () => {
    writeFileSync(catalog, '確認後');
  }, { cli, args: ['--menu'], env });
  assert.match(error, /照合結果が変わった/);
  assert.deepEqual(readdirSync(b.f.privateRoot), []);
});

test('メニュー 7 はモデル・Orca 照会なしで復旧差分を表示し、yes の場合だけ保存する', { skip: !orcaPlatform }, (t) => {
  const b = bulkFixture(t);
  const { cli, ledger } = bulkPlanFixture(b);
  const input = `7\n${b.f.privateRoot}\n架空製品\n`;
  for (const confirm of ['', '\n', 'no\n', 'yes\n']) {
    const result = run(b.f, { cli, args: ['--menu'], env: b.env, input: input + confirm });
    assert.equal(result.status, confirm === '' ? 1 : 0, result.stderr);
    assert.match(result.stdout, /差分: 直近の追加を取り消す[\s\S]*本人専用.*同期.*yes と入力/);
    assert.doesNotMatch(result.stdout, /^Worker モデル ID:|^Git リポジトリの親フォルダ/m);
    assert.deepEqual(b.calls(), []);
    assert.equal(readFileSync(ledger, 'utf8'), confirm === 'yes\n' ? '保存済み\n["復旧","架空製品",null]\n' : '保存済み\n');
  }
});

test('実メニューで既存1件を保持して all で11件にし、再実行は無変更、7 で台帳2枚をバイト単位で復旧する', { skip: !orcaPlatform }, (t) => {
  const b = bulkFixture(t, 11);
  const distribution = zipCopy(b.f.root);
  const cli = join(distribution, 'tools', 'init.mjs');
  const menu = (input) => {
    const result = run(b.f, { cli, env: b.env, args: ['--menu'], input, timeout: 30000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return result.stdout;
  };
  const documents = ['PROJECT.md', 'REPOSITORIES.md'].map((name) => join(b.dest, name));
  const [project, repositories] = documents;
  const readDocuments = () => documents.map((file) => readFileSync(file));
  assert.match(menu(b.input('1', 'vendor/model-1', 'yes')), /台帳2枚を作成しました/);
  const originalRows = rows(readFileSync(repositories, 'utf8')).slice(2);
  assert.equal(originalRows.length, 1);
  const note = '手書きの製品メモ';
  const role = '手書きの役割';
  const crlf = (text) => text.replace(/\r?\n/g, '\r\n');
  writeFileSync(project, crlf(`${readFileSync(project, 'utf8')}\n${note}\n`));
  writeFileSync(repositories, crlf(readFileSync(repositories, 'utf8').replace(
    /^\| `repo-0` .*\| 未確認 \|\r?$/m, (line) => line.replace(/未確認 \|\r?$/, `${role} |`),
  )));
  const before = readDocuments();
  const originalRow = before[1].toString('utf8').split('\r\n').find((line) => line.startsWith('| `repo-0` '));
  assert.ok(originalRow?.endsWith(`| ${role} |`));

  const preview = menu(b.input('all', 'yes'));
  assert.match(preview, /プレビュー:[\s\S]*追加を保存しました/);
  assert.doesNotMatch(preview, /^Worker モデル ID:/m);
  const after = readDocuments();
  const updatedRows = rows(after[1].toString('utf8')).slice(2);
  assert.deepEqual(updatedRows.map(([id, , , path]) => [id, path]),
    b.worktrees.map(({ repoId, path }) => [`\`${repoId}\``, `\`${path}\``]));
  assert.equal(updatedRows[0][8], role);
  const expectedTargets = b.repos.map((path) => `\`${basename(path)}\``).join('、');
  const targetLine = /^\| 対象 \|[^\r\n]+/m;
  assert.ok(after[0].includes(`| 対象 | ${expectedTargets} |\r\n`));
  assert.equal(after[0].toString('utf8').replace(targetLine, ''), before[0].toString('utf8').replace(targetLine, ''));
  assert.equal(after[1].toString('utf8').replace(/^\| `repo-(?:[1-9]|10)` \|[^\r\n]*\r\n/gm, ''), before[1].toString('utf8'));

  const snapshot = () => readdirSync(b.dest).sort().map((name) => {
    const path = join(b.dest, name);
    const { ino, mtimeNs, ctimeNs } = lstatSync(path, { bigint: true });
    return { name, ino, mtimeNs, ctimeNs, bytes: readFileSync(path) };
  });
  const saved = snapshot();
  const repeat = menu(b.input('all'));
  assert.match(repeat, /変更はありません。書き込みませんでした/);
  assert.doesNotMatch(repeat, /yes と入力/);
  assert.deepEqual(snapshot(), saved);
  assert.deepEqual(b.calls(), [b.show[0], b.show[0], ...b.show, ...b.show, ...b.show]);

  assert.match(menu(`7\n${b.f.privateRoot}\n架空製品\nyes\n`), /直近の一括追加を復旧しました/);
  assert.deepEqual(readDocuments(), before);
  assert.deepEqual(b.calls(), [b.show[0], b.show[0], ...b.show, ...b.show, ...b.show]);
});

test('確認後の Orca 応答が変化・失敗したら保存せず、生の応答も表示しない', { skip: !orcaPlatform, timeout: 10000 }, async (t) => {
  for (const field of ['repoId', 'selector', 'path', 'environment', 'archived', 'invalid']) {
    await t.test(field, async (t) => {
      const f = fixture(t);
      const fake = orcaFixture(f);
      const responseFile = join(f.root, 'orca-response');
      const valid = orcaWorktree(f.repo);
      const response = (worktree) => JSON.stringify({ ok: true, result: { worktree } });
      const changes = {
        repoId: { repoId: 'replacement-repo' },
        selector: { address: { ...valid.address, worktree: 'identity:wt2:local:cmVwbGFjZWQ' } },
        path: { path: join(f.root, 'Other') },
        environment: { address: { ...valid.address, environment: 'remote' } },
        archived: { isArchived: true },
      };
      writeFileSync(responseFile, response(valid));
      const errors = await swapBeforeConfirmation(t, f, answers(f), () => {
        writeFileSync(responseFile, field === 'invalid' ? '架空の応答エラー' : response({ ...valid, ...changes[field] }));
      }, { args: ['--orca'], env: { ...fake.env, OWC_TEST_RESPONSE_FILE: responseFile } });
      assert.match(errors, orcaChanged);
      const reason = { repoId: '登録情報変更', selector: '登録情報変更', path: 'パス不一致', environment: '環境不一致',
        archived: '状態不一致', invalid: '照会・解析失敗' }[field];
      assert.match(errors, new RegExp(`（${reason}）`));
      assert.doesNotMatch(errors, /非公開の生出力|架空の応答エラー|replacement-repo|cmVwbGFjZWQ/);
      assert.deepEqual(readFileSync(fake.calls, 'utf8').trim().split('\n').map(JSON.parse),
        Array.from({ length: 2 }, () => ['worktree', 'show', '--worktree', `path:${f.repo}`, '--json']));
      assert.deepEqual(readdirSync(f.privateRoot), []);
    });
  }
});

test('確認後に同じパスの Orca 実行ファイルが交換されたら起動せず保存しない', { skip: process.platform !== 'linux', timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const bin = join(f.root, 'Bin');
  const launcher = join(bin, 'orca-ide');
  const calls = join(f.root, 'explicit-calls');
  mkdirSync(bin);
  const script = '#!/bin/sh\nprintf "called\\n" >> "$OWC_TEST_CALLS"\nprintf "%s\\n" "$OWC_TEST_RESPONSE"\n';
  writeFileSync(launcher, script, { mode: 0o700 });
  const errors = await swapBeforeConfirmation(t, f, answers(f), () => {
    renameSync(launcher, join(bin, 'old'));
    writeFileSync(launcher, script, { mode: 0o700 });
  }, { args: ['--orca', '--orca-cli', launcher], env: {
    OWC_TEST_CALLS: calls, OWC_TEST_RESPONSE: JSON.stringify({ ok: true, result: { worktree: orcaWorktree(f.repo) } }),
  } });
  assert.match(errors, orcaChanged);
  assert.equal(readFileSync(calls, 'utf8'), 'called\n');
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('確認後は元の入力リンクを解決し直し、別の Git ルートを指したら保存しない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const alias = join(f.root, 'Repo alias');
  const second = join(f.root, 'Second');
  mkdirSync(second);
  git(second, 'init', '--quiet');
  symlinkSync(f.repo, alias, 'junction');
  const errors = await swapBeforeConfirmation(t, f, answers(f, { repos: [`"${alias}"`] }), () => {
    rmSync(alias);
    symlinkSync(second, alias, 'junction');
  });
  assert.match(errors, gitChanged);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('確認後に Git ルートを解決できなければ非公開ルートも作らない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const privateRoot = join(f.root, '新規 領域');
  const errors = await swapBeforeConfirmation(t, f, answers(f, { privateRoot }), () => {
    renameSync(f.repo, join(f.root, 'Old Repo'));
  });
  assert.match(errors, gitChanged);
  assert.throws(() => lstatSync(privateRoot), { code: 'ENOENT' });
});

test('同じパスの Git ルートまたは共通管理ディレクトリが交換されたら保存しない', { timeout: 10000 }, async (t) => {
  for (const target of ['root', 'common']) {
    await t.test(target, async (t) => {
      const f = fixture(t);
      const errors = await swapBeforeConfirmation(t, f, answers(f), () => {
        const old = join(f.root, 'Old');
        if (target === 'root') {
          renameSync(f.repo, old);
          mkdirSync(f.repo);
          renameSync(join(old, '.git'), join(f.repo, '.git'));
        } else {
          const common = join(f.repo, '.git');
          renameSync(common, old);
          cpSync(old, common, { recursive: true });
        }
      });
      assert.match(errors, gitChanged);
      assert.deepEqual(readdirSync(f.privateRoot), []);
    });
  }
});

test('同じパスのリンク済み Worktree 管理ディレクトリが交換されたら保存しない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  seedCommit(f.repo);
  const worktree = join(f.root, 'Linked Worktree');
  git(f.repo, 'worktree', 'add', '--quiet', '--detach', worktree);
  const admin = git(worktree, 'rev-parse', '--absolute-git-dir');
  const errors = await swapBeforeConfirmation(t, f, answers(f, { repos: [worktree] }), () => {
    const old = join(f.root, 'Old Admin');
    renameSync(admin, old);
    cpSync(old, admin, { recursive: true });
  });
  assert.match(errors, gitChanged);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

test('確認前に origin/HEAD のベース候補が変わったら保存しない', { timeout: 5000 }, async (t) => {
  const f = fixture(t);
  const commit = seedCommit(f.repo);
  for (const branch of ['trunk', 'other']) git(f.repo, 'update-ref', `refs/remotes/origin/${branch}`, commit);
  git(f.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  const errors = await swapBeforeConfirmation(t, f, answers(f), () => {
    git(f.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/other');
  });
  assert.match(errors, gitChanged);
  assert.deepEqual(readdirSync(f.privateRoot), []);
});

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

test('Setup は Git の前提不足を台帳作成・入力の前に案内する', { skip: process.platform === 'win32' }, (t) => {
  const f = fixture(t);
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  const shim = join(bin, 'git');
  for (const [version, reason] of [['git version 2.49.99', /未対応/], ['private-invalid-version', /応答形式/]]) {
    writeFileSync(shim, `#!/bin/sh\nfor last do :; done\n[ "$last" = --version ] || exit 92\nprintf '%s\\n' '${version}'\n`, { mode: 0o755 });
    for (const args of [[], ['--dry-run']]) {
      const result = run(f, { args, env: { PATH: bin } });
      assert.equal(result.status, 1, result.error?.message);
      assert.match(result.stderr, /Git.*2\.50\.0/);
      assert.match(result.stderr, reason);
      assert.doesNotMatch(result.stderr, /private-invalid-version/);
      assert.equal(result.stdout, '');
      assert.deepEqual(readdirSync(f.privateRoot), []);
    }
  }
});
