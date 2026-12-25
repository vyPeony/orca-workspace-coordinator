import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fillProject, fillRepositories } from '../dist/init.mjs';
import { migrateLedgers as migrate } from '../dist/ledger-migration.mjs';

const files = ['PROJECT.md', 'REPOSITORIES.md'];
const load = (dir) => Object.fromEntries(files.map((name) =>
  [name, readFileSync(new URL(`../${dir}/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n')]));
const templates = load('templates/workspace');
const atlas = load('examples/Atlas');
const extended = (source, name, transform) => ({ ...source, [name]: transform(source[name]) });
const projectRow = (source, row) => extended(source, files[0], (md) =>
  md.replace('\n\n- repo', `\n${row}\n\n- repo`));

test('標準の PROJECT 表に新規必須行だけを追加する', () => {
  const next = projectRow(templates, '| 照合状況 | 未確認 |');
  const current = extended(atlas, files[0], (md) => md + '\n## 個人メモ\n架空の追記。\n');
  const result = migrate(templates, next, current);
  assert.equal(result.status, 'changes');
  assert.deepEqual(result.fields, [{ file: files[0], name: '照合状況' }]);
  assert.deepEqual(result.candidate, projectRow(current, '| 照合状況 | 未確認 |'));
  assert.deepEqual(migrate(templates, next, result.candidate), { status: 'unchanged' });
});

const repoColumn = (source, name, value, separator = '---') => extended(source, files[1], (md) => {
  let row = 0;
  return md.replace(/^\|[^\r\n]*\|(?=\r?$)/gm, (line) =>
    `${line} ${[name, separator][row++] ?? value} |`);
});

test('個人列と複数 repo 行に新規列を足し、既存セルをそのまま残す', () => {
  const next = repoColumn(templates, '照合状態', '未確認', ':---:');
  const current = repoColumn(atlas, '個人メモ', '架空の A \\| B');
  const result = migrate(templates, next, current);
  assert.equal(result.status, 'changes');
  assert.deepEqual(result.fields, [{ file: files[1], name: '照合状態' }]);
  assert.deepEqual(result.candidate, repoColumn(current, '照合状態', '未確認', ':---:'));
  assert.deepEqual(migrate(templates, next, result.candidate), { status: 'unchanged' });
});

test('新規列が既にあれば空欄も含めて変更しない', () => {
  const next = repoColumn(templates, '照合状態', '未確認');
  const current = repoColumn(atlas, '照合状態', '');
  assert.deepEqual(migrate(templates, next, current), { status: 'unchanged' });
});

test('任意の行・列と説明文は移行対象にしない', () => {
  const next = repoColumn(projectRow(templates, '| 追加メモ（任意） | 架空値 |'), '参照先 (optional)', '架空値');
  assert.deepEqual(migrate(templates, next, atlas), { status: 'unchanged' });
});

test('列の改名は、行の追加と同時でも両方を競合にする', () => {
  const next = extended(projectRow(templates, '| 照合状況 | 未確認 |'), files[1], (md) => md.replace('member ID', 'メンバー識別子'));
  assert.deepEqual(migrate(templates, next, atlas), { status: 'conflict', file: files[1] });
});

const work = fileURLToPath(new URL('../', import.meta.url));
const cli = join(work, 'tools', 'ledger-migration.mjs');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), '.ledger-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [old, next, current, output] = ['架空 旧', '架空 新', '架空 現在', '架空 候補'].map((dir) => join(root, dir));
  const updated = repoColumn(projectRow(templates, '| 照合状況 | 架空の転記禁止値 |'), '照合状態', '未確認');
  for (const [dir, data] of [[old, templates], [next, updated], [current, atlas]]) {
    mkdirSync(dir);
    for (const name of files) writeFileSync(join(dir, name), data[name]);
  }
  mkdirSync(join(next, 'SOUL.md'));
  const args = ['--old', old, '--new', next, '--current', current];
  const run = (...extra) => spawnSync(process.execPath, [cli, ...args, ...extra], { cwd: root, encoding: 'utf8', timeout: 5000 });
  return { root, old, next, current, output, args, run };
}

test('CLI は既定で読取のみ、明示時は2ファイルだけ出力し、再比較で変更なし', (t) => {
  const { root, current, output, args, run } = fixture(t);
  const before = readdirSync(root).sort();
  const preview = run();
  assert.equal(preview.status, 1);
  assert.match(preview.stdout, /候補あり[\s\S]*PROJECT\.md: 照合状況[\s\S]*REPOSITORIES\.md: 照合状態/);
  assert.doesNotMatch(preview.stdout + preview.stderr, /架空|atlas|ExampleSource|未確認/i);
  assert.deepEqual(readdirSync(root).sort(), before);
  assert.equal(run('--output', output).status, 0);
  assert.deepEqual(readdirSync(output).sort(), files);
  const candidate = repoColumn(projectRow(atlas, '| 照合状況 | 未確認 |'), '照合状態', '未確認');
  for (const name of files) {
    assert.equal(readFileSync(join(output, name), 'utf8'), candidate[name]);
    assert.equal(readFileSync(join(current, name), 'utf8'), atlas[name]);
  }
  assert.equal(run('--output', output).status, 2);
  const retry = spawnSync(process.execPath, [cli, ...args.slice(0, -1), output], { encoding: 'utf8', timeout: 5000 });
  assert.equal(retry.status, 0);
  assert.match(retry.stdout, /^変更なし/);
});

test('CLI は片方の競合で候補先を一切作らない', (t) => {
  const { current, output, run } = fixture(t);
  const name = files[1];
  writeFileSync(join(current, name), atlas[name].replace('| `atlas-api` |', '| `atlas-api` | 余分 |'));
  const result = run('--output', output);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /競合: REPOSITORIES\.md/);
  assert.doesNotMatch(result.stdout + result.stderr, /架空|atlas|余分/i);
  assert.equal(existsSync(output), false);
});

test('CLI は誤引数と不足・不正なファイル、入力配下の出力を拒む', (t) => {
  const { root, next, current, output, run } = fixture(t);
  const nested = join(current, '新規候補');
  for (const args of [['--extra', '架空'], ['--output'], ['--current', current], ['--output', nested]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stdout + result.stderr, /架空|新規候補/);
  }
  assert.equal(existsSync(nested), false);
  const alias = join(root, '入力へのリンク');
  symlinkSync(current, alias, 'junction');
  assert.equal(run('--output', join(alias, '新規候補')).status, 2);
  assert.equal(existsSync(nested), false);
  const file = join(next, files[0]);
  rmSync(file);
  assert.equal(run('--output', output).status, 2);
  writeFileSync(file, Buffer.from([255, 254]));
  assert.equal(run('--output', output).status, 2);
  assert.equal(existsSync(output), false);
});

function distributionFixture(t) {
  const { root, args } = fixture(t);
  // RED でも作業中の配布コピーには出力しない。
  const distribution = join(root, '架空 配布');
  const script = join(distribution, 'tools', 'ledger-migration.mjs');
  mkdirSync(join(distribution, 'tools'), { recursive: true });
  mkdirSync(join(distribution, 'dist'));
  copyFileSync(cli, script);
  copyFileSync(join(work, 'dist', 'ledger-migration.mjs'), join(distribution, 'dist', 'ledger-migration.mjs'));
  const run = (output) => spawnSync(process.execPath, [script, ...args, '--output', output], { cwd: root, encoding: 'utf8', timeout: 5000 });
  return { root, distribution, run };
}

function assertOutputRefused(result, target) {
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^エラー: 出力先に新規作成できません\s*$/);
  assert.equal(existsSync(target), false);
}

test('CLI は配布ルート配下への出力を拒む', (t) => {
  const { distribution, run } = distributionFixture(t);
  const output = join(distribution, 'tools', '架空 候補');
  assertOutputRefused(run(output), output);
});

test('CLI は配布ルートを指す外部リンク経由の出力を拒む', (t) => {
  const { root, distribution, run } = distributionFixture(t);
  const alias = join(root, '配布へのリンク');
  symlinkSync(distribution, alias, 'junction');
  assertOutputRefused(run(join(alias, '架空 候補')), join(distribution, '架空 候補'));
});

test('CLI は配布ルート内から外を指すリンク経由の出力も拒む', (t) => {
  const { root, distribution, run } = distributionFixture(t);
  const alias = join(distribution, '外へのリンク');
  const outside = join(root, '架空 出力先');
  mkdirSync(outside);
  symlinkSync(outside, alias, 'junction');
  assertOutputRefused(run(join(alias, '架空 候補')), join(outside, '架空 候補'));
});

test('CLI は名前の先頭が共通する配布ルートの隣には出力できる', (t) => {
  const { distribution, run } = distributionFixture(t);
  const output = `${distribution}-外部`;
  assert.equal(run(output).status, 0);
  assert.deepEqual(readdirSync(output).sort(), files);
});

test('初期化の生成結果に追記した個人表とコード例はそのまま残す', () => {
  const repositories = [{ path: 'D:\\ExampleSource\\Atlas', name: 'Atlas', base: 'topic' }];
  const note = '\n## 追記\n\n| 個人項目 | 値 |\n| --- | --- |\n| 項目 | 架空値 |\n\n```md\n| 項目 | 記入欄 |\n| --- | --- |\n```\n';
  const current = {
    [files[0]]: fillProject(templates[files[0]], {
      id: 'Atlas', model: 'example/model', version: 'v-example', privateRoot: 'D:\\ExamplePrivate',
      destination: 'D:\\ExamplePrivate\\Atlas', repositories,
    }) + note,
    [files[1]]: fillRepositories(templates[files[1]], repositories),
  };
  const next = projectRow(templates, '| 照合状況 | |');
  assert.deepEqual((migrate(templates, next, current)).candidate, projectRow(current, '| 照合状況 | |'));
});

test('改行混在・BOM・末尾改行なしを保つ', () => {
  const beforeTable = (source, name) => source[name].split('\n\n- ')[0];
  const current = {
    [files[0]]: '\uFEFF' + beforeTable(atlas, files[0]).replaceAll('\n', '\r\n').replace('台帳\r\n', '台帳\n'),
    [files[1]]: '\uFEFF' + beforeTable(atlas, files[1]).replaceAll('\n', '\r\n') + '\r\n\r\n',
  };
  const next = repoColumn(projectRow(templates, '| 照合状況 | |'), '照合状態', '未確認');
  const result = migrate(templates, next, current);
  assert.deepEqual(result.candidate, repoColumn({ ...current, [files[0]]: current[files[0]] + '\r\n| 照合状況 | |' }, '照合状態', '未確認'));
});

test('既存行を区別できない場合は競合にする', () => {
  const next = projectRow(templates, '| 照合状況 | 未確認 |');
  for (const broken of [
    projectRow(atlas, '| 対象 | 別の値 |'),
    extended(atlas, files[0], (md) => md.replace('| 対象外 |', '| 除外対象 |')),
    extended(atlas, files[0], (md) => md + '\n| 項目 | 記入欄 |\n| --- | --- |\n'),
    extended(atlas, files[0], (md) => md + '\n項目 | 記入欄\n--- | ---\n'),
    projectRow(atlas, '壊れた行'),
  ]) {
    assert.deepEqual(migrate(templates, next, broken), { status: 'conflict', file: files[0] });
  }
});