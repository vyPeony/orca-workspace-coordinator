import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const templates = fileURLToPath(new URL('../templates/workspace/', import.meta.url));
const example = fileURLToPath(new URL('../examples/Atlas/', import.meta.url));
const ledgers = ['PROJECT.md', 'REPOSITORIES.md'];
const task = 'Tasks/active/TASK-001-status-banner.md';
const decision = 'Decisions/DECISION-001-status-source.md';
const readMarkdown = (root, file) => readFile(join(root, file), 'utf8');

function tableRows(markdown) {
  return markdown.split(/\r?\n/).filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

function projectValue(markdown, field) {
  const rows = tableRows(markdown).filter(([label]) => label.startsWith(`\`${field}\``));
  assert.equal(rows.length, 1, `${field} の記入欄は一つ必要`);
  return rows[0][1];
}

async function checkLinks(root, file, required = []) {
  const markdown = await readMarkdown(root, file);
  const targets = new Set();
  // 配布台帳で使うインライン Markdown リンクのファイル部分を検査する。
  for (const [, bracketed, bare] of markdown.matchAll(/\[[^\]\r\n]+\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))[^\r\n)]*\)/g)) {
    const href = bracketed ?? bare;
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) continue;
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    const target = resolve(root, dirname(file), path);
    const fromRoot = relative(root, target);
    assert.ok(!isAbsolute(path) && !isAbsolute(fromRoot)
      && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`), `${file}: 配布範囲外のリンク ${href}`);
    await stat(target).catch((error) => assert.fail(`${file}: リンク先 ${href}: ${error.code}`));
    targets.add(fromRoot.split(sep).join('/'));
  }
  for (const target of required) {
    assert.ok(targets.has(target), `${file}: 必須リンク ${target} がない`);
  }
}

test('初回コピーは空欄の台帳2枚だけで成立する', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), '個人 領域-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  for (const file of ledgers) await copyFile(join(templates, file), join(workspace, file));
  assert.deepEqual((await readdir(workspace)).sort(), ledgers);

  const project = await readMarkdown(workspace, ledgers[0]);
  const repositories = await readMarkdown(workspace, ledgers[1]);
  assert.equal(projectValue(project, 'projectId'), '');
  assert.equal(projectValue(project, 'workerModelId'), '未確認');
  const repoRows = tableRows(repositories);
  assert.deepEqual(repoRows[0].slice(0, 5), ['repo ID', 'member ID', 'member 名', 'repo の絶対パス', 'Workspace ID']);
  assert.deepEqual(repoRows.slice(2), [['未確認', '未確認', '', '', '未確認', '未確認', '未確認', '未確認', '']]);
  await checkLinks(workspace, ledgers[0], [ledgers[1]]);
  await checkLinks(workspace, ledgers[1], [ledgers[0]]);

  // 壊したのは隔離コピーだけ。必須リンクが残っていても追加のリンク切れは失敗する。
  await writeFile(join(workspace, ledgers[0]), `${project}\n[任意資料](ARCHITECTURE.md)\n`);
  await assert.rejects(checkLinks(workspace, ledgers[0], [ledgers[1]]), /ARCHITECTURE\.md: ENOENT/);
});

test('未記入の配布票に Atlas の値や削除許可を持ち込まない', async () => {
  const filledProject = await readMarkdown(example, ledgers[0]);
  assert.match(projectValue(filledProject, 'projectId'), /^`atlas`$/);
  assert.match(projectValue(filledProject, 'workerModelId'), /^`example-model-id`/);
  for (const file of [...ledgers, 'ARCHITECTURE.md', 'DECISION.md', 'TASK.md']) {
    assert.doesNotMatch(await readMarkdown(templates, file),
      /\b(?:atlas|ws-atlas|example-model-id|(?:worker|task|dispatch|session)-example-\d+|(?:TASK|DECISION)-001)\b/i, file);
  }

  const blankTask = await readMarkdown(templates, 'TASK.md');
  assert.match(blankTask, /^- 許可された操作・対象外:[\t ]*\r?$/m);
  for (const [label, value] of [
    ['Task Folder', '削除不可'], ['Worktree（repo ごと）', '削除不可'],
    ['作業ブランチ（repo ごと）', '削除不可'], ['削除可否の確認根拠', '未確認'],
  ]) {
    const prefix = `- ${label}:`;
    const fields = blankTask.split(/\r?\n/).filter((line) => line.startsWith(prefix));
    assert.deepEqual(fields.map((line) => line.slice(prefix.length).trim()), [value], label);
  }
  const workerRows = tableRows(blankTask);
  const header = workerRows.findIndex((row) => row.includes('起動時の要求モデル ID') && row.includes('観測した実効モデル ID'));
  assert.notEqual(header, -1, '起動記録に要求・実効モデルの欄が必要');
  assert.deepEqual(workerRows.slice(header + 2), [Array(workerRows[header].length).fill('未確認')]);
});

test('Atlas の作業経路を台帳・タスク票・判断票の実リンクでたどれる', async () => {
  await checkLinks(example, ledgers[0], [ledgers[1], task, decision]);
  await checkLinks(example, ledgers[1], [ledgers[0]]);
  await checkLinks(example, 'ARCHITECTURE.md', ledgers);
  await checkLinks(example, task, [...ledgers, decision]);
  await checkLinks(example, decision, [ledgers[0], task]);
});
