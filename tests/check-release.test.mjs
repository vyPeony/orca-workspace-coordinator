import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const ubuntuTest = (name, fn) => test(name, {
  skip: process.platform !== 'linux' && 'Ubuntu 専用の公開前ローカル検査',
}, fn);
const tool = new URL('../tools/check-release.mjs', import.meta.url);

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'release-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, '架空 配布');
  const scratch = join(dir, 'scratch');
  mkdirSync(cwd);
  mkdirSync(scratch);
  const env = {
    PATH: process.env.PATH, HOME: dir, TMPDIR: scratch,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const put = (path, content) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  };
  git('init', '-q', '--template=');
  put('README.md', '# 架空配布\n[資料](docs/%E8%B3%87%E6%96%99%20A.html?view=1#test)\n');
  put('docs/資料 A.html', '<a href="../README.md">README</a>\n');
  put('docs/bytes.bin', Buffer.from([0, 255, 13, 10]));
  put('src/main.mts', 'export const value: number = 1;\n');
  put('dist/main.mjs', 'export const value = 1;\n');
  // このテスト自身は架空 ZIP に含めず、内側の Node テストを一度だけ実行する。
  put('tests/smoke.test.mjs', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\nimport { value } from '../dist/main.mjs';\ntest('isolated', () => { assert.equal(value, 1); assert.ok(!existsSync('.git') && !existsSync('untracked.md')); });\n");
  const cli = join(cwd, 'tools/check-release.mjs');
  mkdirSync(dirname(cli));
  copyFileSync(tool, cli);
  git('add', '--all');
  const run = () => {
    const result = spawnSync(process.execPath, [cli], { cwd: dir, env, encoding: 'utf8', timeout: 90000 });
    assert.equal(result.error, undefined);
    assert.deepEqual(readdirSync(scratch), [], '検査後に一時物を残さない');
    return { status: result.status, output: result.stdout + result.stderr };
  };
  return { cwd, git, put, run, env };
}

ubuntuTest('固定したステージの ZIP を検査し、未ステージと未追跡を読まない', (t) => {
  const { git, put, run } = fixture(t);
  const oid = git('write-tree');
  put('README.md', '[壊れたリンク](missing.md)\n');
  put('src/main.mts', 'invalid!\n');
  put('untracked.md', '[未追跡](missing.md)\n');
  put('.gitattributes', '* export-ignore\n');
  const { status, output } = run();
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`tree: ${oid}`));
  assert.match(output, /合格/);
  assert.equal(git('write-tree'), oid);
});

ubuntuTest('別の Git インデックスを指定されたら通常のステージを検査せず停止する', (t) => {
  const { cwd, git, put, run, env } = fixture(t);
  const normalTree = git('write-tree');
  const index = join(cwd, '.git', 'synthetic-alternate-index');
  env.GIT_INDEX_FILE = index;
  git('read-tree', normalTree);
  put('README.md', '[壊れたリンク](missing.md)\n');
  git('add', 'README.md');
  assert.notEqual(git('write-tree'), normalTree);

  const { status, output } = run();
  assert.equal(status, 1, output);
  assert.match(output, /保留:.*GIT_INDEX_FILE/);
  assert.doesNotMatch(output, /tree:|合格|synthetic-alternate-index/);
});

for (const variable of ['GIT_INDEX_FILE', 'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) {
  ubuntuTest(`${variable} が空でも指定されていれば停止する`, (t) => {
    const { env, run } = fixture(t);
    env[variable] = '';
    const { status, output } = run();
    assert.equal(status, 1, output);
    assert.match(output, new RegExp(`保留:.*${variable}`));
    assert.doesNotMatch(output, /tree:|合格/);
  });
}

function reject(t, edit, diagnostic, hidden = '') {
  const sample = fixture(t);
  edit(sample);
  sample.git('add', '--all');
  const oid = sample.git('write-tree');
  const { status, output } = sample.run();
  assert.equal(status, 1, output);
  assert.match(output, new RegExp(`tree: ${oid}`));
  assert.match(output, diagnostic);
  if (hidden) assert.ok(!output.includes(hidden), '診断に入力値を含めない');
}

for (const attr of ['export-ignore', 'export-subst']) {
  ubuntuTest(`ステージの ${attr} を拒否する`, (t) => {
    reject(t, ({ put }) => put('.gitattributes', `README.md ${attr}\n`), /除外・置換属性/);
  });
}

ubuntuTest('シンボリックリンクを通常ファイルとして展開しない', (t) => {
  reject(t, ({ cwd }) => symlinkSync('README.md', join(cwd, 'link.md')), /通常ファイル・ディレクトリ以外/);
});

ubuntuTest('ローカル属性がディレクトリを除外した ZIP は展開後の照合で失敗する', (t) => {
  reject(t, ({ put }) => put('.git/info/attributes', 'docs export-ignore\n'), /Git blob と ZIP/);
});

ubuntuTest('実際に展開した ZIP の同じパスに異なるバイトがあれば失敗する', (t) => {
  const { cwd, env, run } = fixture(t);
  const bin = join(dirname(cwd), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'unzip'), '#!/bin/sh\n/usr/bin/unzip "$@" || exit "$?"\nprintf altered > "$4/docs/bytes.bin"\n', { mode: 0o700 });
  env.PATH = `${bin}:${env.PATH}`;
  const { status, output } = run();
  assert.equal(status, 1, output);
  assert.match(output, /Git blob と ZIP.*バイト/);
});

ubuntuTest('配布文書以外の機密候補も値を出さず止める', (t) => {
  const marker = 'synthetic-value-not-for-display-123';
  reject(t, ({ put }) => put('src/local.json', `{"api_key": "${marker}"}\n`), /機密候補/, marker);
});

ubuntuTest('機密候補のファイル名も表示しない', (t) => {
  const name = '.env.synthetic-private-name';
  reject(t, ({ put }) => put(`docs/${name}`, 'sample\n'), /機密候補/, name);
});

ubuntuTest('名前だけで判別できる個人の作業記録も検出する', (t) => {
  reject(t, ({ put }) => put('Tasks/active/record.md', '架空の作業記録\n'), /機密候補/, 'record.md');
});

ubuntuTest('Markdown の参照形式と HTML の非引用属性のリンク切れを検出する', (t) => {
  reject(t, ({ put }) => {
    put('README.md', '[資料][file]\n\n[file]: <missing-private-name.md>\n');
    put('docs/more.html', '<img\n src=absent-private-name.png>\n');
  }, /相対リンク候補: 2 件/, 'private-name');
});

ubuntuTest('パーセント符号化された配布範囲外リンクを拒否する', (t) => {
  reject(t, ({ put }) => put('README.md', '[外](%2e%2e/outside.md)\n'), /相対リンク候補: 1 件/);
});

ubuntuTest('入れ子の src も再ビルドする', (t) => {
  reject(t, ({ put }) => put('src/nested/extra.mts', 'export const other = 2;\n'), /再ビルドと dist/);
});

ubuntuTest('同じパスで dist のバイトが異なると失敗する', (t) => {
  reject(t, ({ put }) => put('dist/main.mjs', 'export const value = 2;\n'), /再ビルドと dist.*バイト/);
});

ubuntuTest('配布済み dist の余分なファイルを拒否する', (t) => {
  reject(t, ({ put }) => put('dist/old.mjs', 'export {};\n'), /再ビルドと dist/);
});

ubuntuTest('Node テストの失敗では子の出力を表示しない', (t) => {
  const marker = 'synthetic-test-detail-123';
  reject(t, ({ put }) => put('tests/smoke.test.mjs', `throw new Error('${marker}');\n`), /隔離 Node テスト/, marker);
});

ubuntuTest('SQLite の台帳本体とジャーナルを配布しない', (t) => {
  for (const name of ['workspace.db','workspace.db-journal','workspace.db-wal']) {
    reject(t, ({ put }) => put(name, '架空の台帳'), /機密候補/, name);
  }
});
