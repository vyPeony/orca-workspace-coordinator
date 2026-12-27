import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const source = new URL('../', import.meta.url);
function verify({ distribution = source, env = process.env, input = '' } = {}) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('tools/verify.mjs', distribution))], {
    env, input, encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(result.error);
  return result;
}

test('実行中の正式 Node.js と Git の最低版を確認する', () => {
  const result = verify();
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^Node\.js：合格\r?\nGit：合格/m);
});

function sandbox() {
  const temp = mkdtempSync(join(tmpdir(), 'owc-verify-test-'));
  return { temp, env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp } };
}

test('実際の初期化プレビューを架空の Git 2 件で無書込のまま通過する', () => {
  const { temp, env } = sandbox();
  const result = verify({ env });
  assert.match(result.stdout, /^初期化プレビュー：合格$/m);
  const [attempt, ...extra] = readdirSync(temp);
  assert.deepEqual(extra, []);
  assert.deepEqual(readFileSync(join(temp, attempt, 'distribution', 'tools', 'distribution-lock.mjs')),
    readFileSync(new URL('tools/distribution-lock.mjs', source)));
  const repos = readdirSync(join(temp, attempt)).filter((name) => name.includes(' '));
  assert.equal(repos.length, 2);
  for (const repo of repos) {
    assert.match(repo, /\p{Script=Han}/u);
    assert.deepEqual(readdirSync(join(temp, attempt, repo)), ['.git']);
    assert.equal(existsSync(join(temp, attempt, repo, '.git', 'hooks')), false);
  }
});

test('架空の製品と Git 2 件を含む台帳2枚を作成する', () => {
  const { temp, env } = sandbox();
  const result = verify({ env });
  assert.match(result.stdout, /^台帳作成：合格$/m);
  const [attempt] = readdirSync(temp);
  const parent = join(temp, attempt, 'Private', 'Projects', 'TrialAtlas');
  assert.deepEqual(readdirSync(parent).sort(), ['PROJECT.md', 'REPOSITORIES.md']);
  assert.match(readFileSync(join(parent, 'PROJECT.md'), 'utf8'), /\| `projectId` \| `TrialAtlas` \|/);
  const repos = readFileSync(join(parent, 'REPOSITORIES.md'), 'utf8');
  for (const name of ['試用 クライアント', '試用 サーバー']) {
    assert.ok(repos.includes(`\`${name}\` | \`${join(realpathSync.native(temp), attempt, name)}\``));
  }
});

test('既存を理由とした再実行拒否を確認して正常終了する', () => {
  const { env } = sandbox();
  const result = verify({ env });
  assert.match(result.stdout, /^再実行拒否：合格$/m);
  assert.equal(result.status, 0);
});

test('Git 起動失敗は後続を未実施にし、固定の匿名4行だけを報告する', () => {
  const { temp, env } = sandbox();
  const result = verify({ env: { ...env, PATH: '' } });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 2);
  assert.deepEqual(result.stdout.trimEnd().split('\n').filter((line) => !line.startsWith('再試行')), [
    'Node.js：合格', 'Git：失敗', '初期化プレビュー：未実施', '台帳作成：未実施', '再実行拒否：未実施',
    'Orca／Copilot／Worker：未実施', '実ダブルクリック：本人確認', '一時領域の同期先：本人確認',
    '版：不明', '操作段階：Git', '終了コード：2', '匿名化した症状：確認に失敗した。',
  ]);
  assert.deepEqual(readdirSync(temp), []);
});

function copyDistribution() {
  const { temp, env } = sandbox();
  const copy = join(temp, '配布 テスト');
  const distribution = pathToFileURL(copy + '/');
  const files = ['dist', 'templates/workspace', 'tools/init.mjs', 'tools/verify.mjs', 'tools/distribution-lock.mjs'];
  if (existsSync(new URL('tools/git-prerequisite.mjs', source))) {
    files.push('tools/git-prerequisite.mjs', 'tools/runtime.cjs');
  }
  for (const name of files) {
    cpSync(new URL(name, source), new URL(name, distribution), { recursive: true });
  }
  return { temp, env, distribution };
}

function changedInit(change, prepend = false) {
  const run = copyDistribution();
  const { distribution } = run;
  const init = new URL('tools/init.mjs', distribution);
  const body = readFileSync(init, 'utf8');
  writeFileSync(init, prepend ? change + '\n' + body : body + '\n' + change);
  return run;
}

test('Git 診断が Doctor から分離された配布物でも再実行拒否まで通過する', () => {
  const run = copyDistribution();
  const file = (name) => new URL(name, run.distribution);
  if (!existsSync(file('tools/git-prerequisite.mjs'))) {
    // 公開版の作業ツリーでは親版のモジュール境界だけを再現する。
    const doctor = file('dist/doctor.mjs');
    const body = readFileSync(doctor, 'utf8');
    const withoutGit = body.replace(/^ +Git: new RegExp\(.*\),\r?\n/m, '');
    assert.notEqual(withoutGit, body);
    writeFileSync(doctor, withoutGit);
    writeFileSync(file('tools/runtime.cjs'), 'module.exports = { gitMinimum: "2.50.0" };\n');
    writeFileSync(file('tools/git-prerequisite.mjs'), String.raw`
      import runtime from './runtime.cjs';
      export function gitDiagnosis(query) {
        const version = /^git version (\d{1,8}\.\d{1,8}\.\d{1,8})(?:\.windows\.\d{1,8})?$/.exec(query.stdout.trim())?.[1];
        const [major, minor] = (version ?? '').split('.').map(Number);
        const [minMajor, minMinor] = runtime.gitMinimum.split('.').map(Number);
        return query.code === 0 && (major > minMajor || (major === minMajor && minor >= minMinor))
          ? { status: version } : { status: '失敗', action: 'Git を確認してください。' };
      }
    `);
    const init = file('tools/init.mjs');
    writeFileSync(init, `import './git-prerequisite.mjs';\nimport './runtime.cjs';\n${readFileSync(init, 'utf8')}`);
  }
  const result = verify(run);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^Git：合格$/m);
  assert.match(result.stdout, /^再実行拒否：合格$/m);
  assert.equal(result.status, 0);
});

test('CRLF の配布テンプレートでプレビューと同一バイトの台帳を作成する', () => {
  const run = copyDistribution();
  const names = ['PROJECT.md', 'REPOSITORIES.md'];
  for (const name of names) {
    const file = new URL(`templates/workspace/${name}`, run.distribution);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  const result = verify(run);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^初期化プレビュー：合格\n台帳作成：合格\n再実行拒否：合格$/m);
  assert.equal(result.status, 0);
  const attempt = readdirSync(run.temp).find((name) => name.startsWith('owc-verify-'));
  for (const name of names) {
    const body = readFileSync(join(run.temp, attempt, 'Private', 'Projects', 'TrialAtlas', name), 'utf8');
    assert.match(body, /\r\n/);
    assert.doesNotMatch(body, /(?<!\r)\n/);
  }
});

test('Git 改変で失敗した再実行拒否だけを選び、新規領域で再試行する', () => {
  const run = changedInit(`
    const { appendFileSync, readdirSync: readRetryDirectories } = await import('node:fs');
    if (process.exitCode === 1 && readRetryDirectories('..').filter(name => name.startsWith('owc-verify-')).length === 1) {
      appendFileSync('試用 サーバー/.git/HEAD', 'fictional-private-marker');
    }
  `);
  const result = verify({ ...run, input: 'fictional-private-marker\n2\n5\n' });
  assert.match(result.stdout, /^再実行拒否：失敗$/m);
  assert.match(result.stdout, /^再実行拒否：合格$/m);
  assert.ok(result.stdout.includes('再試行できる番号：5=再実行拒否'));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /fictional-private-marker|配布 テスト|TrialAtlas|owc-verify-/u);
  const attempts = readdirSync(run.temp).filter((name) => name.startsWith('owc-verify-'));
  assert.equal(attempts.length, 2);
  assert.equal(attempts.filter((name) => readFileSync(join(run.temp, name, '試用 サーバー', '.git', 'HEAD'), 'utf8')
    .endsWith('fictional-private-marker')).length, 1);
});

test('Verify.cmd の起動エラーは匿名4行で停止し、pause 後にも終了コードを保持する', () => {
  const script = readFileSync(new URL('Verify.cmd', source), 'utf8');
  assert.doesNotMatch(script, /[^\x0a\x0d\x20-\x7e]/u);
  assert.match(script, /"%OWC_NODE%" "%~dp0tools\\verify\.mjs" 2>nul\r?\n@set "OWC_EXIT=%errorlevel%"/u);
  assert.doesNotMatch(script, /%\*|%[1-9]/u);
  assert.deepEqual(script.trim().split(/\r?\n/u).slice(-7), [
    '@echo Version: unknown', '@echo Stage: startup', '@echo Exit code: %OWC_EXIT%',
    '@echo Anonymous symptom: could not start.', ':finish', '@pause >nul', '@exit /b %OWC_EXIT%',
  ]);
});

test('不正なプレビュー内容を匿名で拒否し、台帳を作成しない', () => {
  const run = changedInit(`
    const original = console.log;
    console.log = (line) => original(line.replace('trial-local-model', 'fictional-private-marker'));
  `, true);
  const result = verify(run);
  assert.match(result.stdout, /^初期化プレビュー：失敗\n台帳作成：未実施$/m);
  assert.equal(result.status, 2);
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /fictional-private-marker|TrialAtlas|owc-verify-/u);
  const attempt = readdirSync(run.temp).find((name) => name.startsWith('owc-verify-'));
  assert.equal(existsSync(join(run.temp, attempt, 'Private')), false);
});

test('子 Node に外部書込用の環境変数を引き継がない', () => {
  const run = changedInit(`
    if (process.env.NODE_COMPILE_CACHE) throw new Error('fictional-private-marker');
  `);
  // 親のキャッシュはテスト専用領域に閉じ込め、子への伝播だけを検査する。
  const result = verify({ ...run, env: { ...run.env, NODE_COMPILE_CACHE: join(run.temp, 'parent-cache'), NODE_DISABLE_COMPILE_CACHE: '1' } });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
});

test('プレビュー中に専用領域の根が改変されたら作成に進まない', () => {
  const run = changedInit(`
    const { utimesSync } = await import('node:fs');
    if (process.argv.includes('--dry-run')) utimesSync('.', 1_000_000_000, 1_000_000_000);
  `);
  const result = verify(run);
  assert.match(result.stdout, /^初期化プレビュー：失敗\n台帳作成：未実施$/m);
  assert.equal(result.status, 2);
});

test('Git は正式な三要素の最低版を要求し、先行版や偽の版番号を通さない', { skip: process.platform === 'win32' }, () => {
  const { temp, env } = sandbox();
  const bin = join(temp, 'git-bin');
  mkdirSync(bin);
  const git = join(bin, 'git');
  for (const [version, expected] of [
    ['2.49.999', '失敗'], ['2.50.0-rc1', '失敗'], ['02.050.0', '失敗'],
    ['2.50.0', '合格'], ['2.50.0.windows.1', '合格'],
  ]) {
    writeFileSync(git, `#!/bin/sh\n[ "$1" = --version ] || exit 1\nprintf '%s\\n' 'git version ${version}'\n`, { mode: 0o700 });
    const result = verify({ env: { ...env, PATH: bin } });
    assert.equal(result.stdout.split('\n')[1], `Git：${expected}`, version);
    assert.equal(result.stderr, '');
    assert.ok(!result.stdout.includes(version));
  }
});

test('Codex 準備は毎回別の親に初期コミット済みの3件と照合用データだけを作る', () => {
  const { temp, env } = sandbox();
  const paths = new Set();
  for (let i = 0; i < 2; i++) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('tools/verify.mjs', source)), '--prepare-codex'],
      { env: { ...env, GIT_DIR: join(temp, 'unused') }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout);
    const atlas = result.stdout.trim().split(/\r?\n/).at(-1);
    paths.add(atlas);
    assert.deepEqual(readdirSync(atlas).sort(), ['Client', 'Common', 'Server']);
    const expected = JSON.parse(readFileSync(join(atlas, '..', 'expected.json'), 'utf8'));
    assert.deepEqual(expected.map(item => item.name), ['Client', 'Server', 'Common']);
    for (const { name, branch, sha } of expected) {
      const cwd = join(atlas, name);
      assert.equal(branch, 'base-' + name.toLowerCase());
      assert.equal(readFileSync(join(cwd, '.git', 'HEAD'), 'utf8').trim(), 'ref: refs/heads/' + branch);
      assert.equal(readFileSync(join(cwd, '.git', 'refs', 'heads', branch), 'utf8').trim(), sha);
      assert.equal(readFileSync(join(cwd, 'README.md'), 'utf8'), '# Atlas ' + name + '\n');
    }
  }
  assert.equal(paths.size, 2);
  assert.equal(readdirSync(temp).length, 2);
});
