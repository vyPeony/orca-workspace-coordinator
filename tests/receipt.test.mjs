import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const tool = fileURLToPath(new URL('../tools/receipt.mjs', import.meta.url));
const template = readFileSync(new URL('../templates/workspace/TASK.md', import.meta.url), 'utf8');
const ticket = template.replace('状態（保管先と一致させる）:', '状態: `active`（保管先: `Tasks/active/`）')
  .replace('Run ID: 未確認', 'Run ID: `run-1`')
  .replace('| 未確認 | 未確認 | 未確認 | 未確認 | 未確認 | 未確認 | 未確認 |',
    '| worker-1 | `task-1` | `dispatch-1` | session-1 | model-1 | model-1 | 一致 |')
  .replace('- 次の一手:', '- 次の一手: 原資料を読む');

function fixture(t, text = ticket, state = 'active') {
  const root = mkdtempSync(join(tmpdir(), 'receipt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'Tasks', state);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, 'TASK-test.md');
  writeFileSync(path, text);
  return { path, folder, text };
}

function cli(path, ...args) {
  return spawnSync(process.execPath, [tool, path, ...args], { encoding: 'utf8' });
}

function ok(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test('再開時は状態、完了記録、再開用メモだけを読み取る', (t) => {
  const { path } = fixture(t);
  const output = ok(cli(path));
  assert.match(output, /状態: active/);
  assert.match(output, /## 再割当前の完了記録/);
  assert.match(output, /## 再開用メモ[\s\S]*原資料を読む/);
  assert.doesNotMatch(output, /作業場所・起動記録|削除可否と保護/);
  assert.equal(readFileSync(path, 'utf8'), ticket);
});

test('完了済みの票を読み取る', (t) => {
  const text = ticket.replaceAll('active', 'completed');
  const { path } = fixture(t, text, 'completed');
  assert.match(ok(cli(path)), /状態: completed/);
  assert.equal(readFileSync(path, 'utf8'), text);
});

const receipt = { runId: 'run-1', taskId: 'task-1', dispatchId: 'dispatch-1', messageId: 'msg-1',
  report: '一部成功', acceptance: '条件A: 合格、条件B: 未検証', evidence: '成果物を照合', next: '条件Bを試す' };
const record = '- Run / Task / Dispatch / 完了通知 ID: run-1 / task-1 / dispatch-1 / msg-1 ｜ 成否と要約: 一部成功 ｜ 受入結果: 条件A: 合格、条件B: 未検証 ｜ 検証根拠・保存先: 成果物を照合 ｜ 未解決・次手: 条件Bを試す ｜ 後続 Dispatch: 未確認';
function append(path, value = receipt) {
  return spawnSync(process.execPath, [tool, path, '--append'], { encoding: 'utf8', input: JSON.stringify(value) });
}

function rejected(result, diagnostic) {
  assert.equal(result.status, 1);
  assert.match(result.stderr, diagnostic);
}

test('CRLF と既存の内容を保ち、条件別の受入結果を一行追記する', (t) => {
  const { path, text } = fixture(t, '\uFEFF' + ticket.replace(/\n/g, '\r\n').trimEnd());
  assert.match(ok(append(path)), /追記しました/);
  const expected = text.replace('後続 Dispatch: 未確認\r\n', `後続 Dispatch: 未確認\r\n${record}\r\n`);
  assert.equal(readFileSync(path, 'utf8'), expected);
});

test('別プロセスで再開でき、同じ報告の再送は一行を重複させない', (t) => {
  const { path } = fixture(t);
  ok(append(path));
  const before = readFileSync(path, 'utf8');
  assert.ok(ok(cli(path)).includes(record));
  assert.match(ok(append(path)), /記録済み/);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('完了済みの票に追記しない', (t) => {
  const text = ticket.replaceAll('active', 'completed');
  const { path } = fixture(t, text, 'completed');
  rejected(append(path), /active/);
  assert.equal(readFileSync(path, 'utf8'), text);
});

test('別の通知 ID または異なる本文による上書きを拒否する', (t) => {
  const { path } = fixture(t);
  ok(append(path));
  const before = readFileSync(path, 'utf8');
  for (const change of [{ messageId: 'msg-2' }, { acceptance: '条件B: 合格' }]) {
    rejected(append(path, { ...receipt, ...change }), /競合/);
    assert.equal(readFileSync(path, 'utf8'), before);
  }
});

test('従来のバッククォート付き ID を照合し、受入結果のない既存行は上書きしない', (t) => {
  const legacy = record.replace('run-1 / task-1 / dispatch-1 / msg-1', '`run-1` / `task-1` / `dispatch-1` / `msg-1`')
    .replace(' ｜ 受入結果: 条件A: 合格、条件B: 未検証', '');
  const { path, text } = fixture(t, ticket.replace(/^- Run \/ Task.*$/m, legacy));
  rejected(append(path), /競合/);
  assert.equal(readFileSync(path, 'utf8'), text);
  writeFileSync(path, text.replace(legacy, record.replace('run-1 / task-1 / dispatch-1 / msg-1', '`run-1` / `task-1` / `dispatch-1` / `msg-1`')));
  assert.match(ok(append(path)), /記録済み/);
});

test('別の割当を保存できるが、完了通知 ID の使い回しは拒否する', (t) => {
  const { path } = fixture(t, ticket.replace(/^(\| worker-1.*)$/m, '$1\n| worker-2 | task-1 | dispatch-2 | session-2 | model-1 | model-1 | 一致 |'));
  ok(append(path));
  rejected(append(path, { ...receipt, dispatchId: 'dispatch-2' }), /競合/);
  ok(append(path, { ...receipt, dispatchId: 'dispatch-2', messageId: 'msg-2' }));
  assert.match(readFileSync(path, 'utf8'), /dispatch-2 \/ msg-2/);
});

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`${name}: 改行のない最終記録の次に一行追記し、再送は重複させない`, (t) => {
    const text = ticket.replace(/## 再割当前の完了記録[\s\S]*?(?=## 再開用メモ)/u, '')
      .replace(/^(\| worker-1.*)$/m, '$1\n| worker-2 | task-1 | dispatch-2 | session-2 | model-1 | model-1 | 一致 |')
      .trimEnd() + `\n\n## 再割当前の完了記録\n\n${record}`;
    const { path, text: original } = fixture(t, text.replaceAll('\n', eol));
    const second = { ...receipt, dispatchId: 'dispatch-2', messageId: 'msg-2' };
    const expected = `${original}${eol}${record.replace('dispatch-1 / msg-1', 'dispatch-2 / msg-2')}`;

    assert.match(ok(append(path, second)), /追記しました/);
    assert.equal(readFileSync(path, 'utf8'), expected);
    assert.match(ok(append(path, second)), /記録済み/);
    assert.equal(readFileSync(path, 'utf8'), expected);
  });
}

test('Run と同じ行の Task・Dispatch を厳密に照合する', (t) => {
  const { path, text } = fixture(t, ticket.replace(/^(\| worker-1.*)$/m, '$1\n| worker-2 | task-2 | dispatch-2 | session-2 | model-1 | model-1 | 一致 |'));
  for (const change of [{ runId: 'run-2' }, { taskId: 'task-2' }, { dispatchId: 'dispatch-2' }]) {
    rejected(append(path, { ...receipt, ...change }), /一致しません/);
    assert.equal(readFileSync(path, 'utf8'), text);
  }
});

test('欠けた欄・重複する欄・割当行・節を拒否する', (t) => {
  const { path } = fixture(t);
  for (const partial of [ticket.replace(/^- Run ID:.*\n/m, ''),
    ticket.replace('Run ID: `run-1`', 'Run ID: `run-1`\n- Run ID: run-1'),
    ticket.replace(/^(\| worker-1.*)$/m, '$1\n$1'), ticket.replace('## 再開用メモ\n', ''),
    ticket + '\n## 再割当前の完了記録\n']) {
    writeFileSync(path, partial);
    rejected(append(path), /ないか、複数/);
    assert.equal(readFileSync(path, 'utf8'), partial);
  }
  writeFileSync(path, ticket);
  ok(append(path));
});

test('コードやコメント内の記録例は識別子の証拠にしない', (t) => {
  const { path } = fixture(t);
  for (const [open, close] of [['```md', '```'], ['<!--', '-->'], ['<pre>', '</pre>']]) {
    const partial = ticket.replace(/^- Run ID:.*$/m, `${open}\n- Run ID: run-1\n${close}`);
    writeFileSync(path, partial);
    rejected(append(path), /Run ID 欄がない/);
    assert.equal(readFileSync(path, 'utf8'), partial);
  }
});

test('コードやコメント内の見出しと完了行を残したまま本物の節に追記する', (t) => {
  const sample = `~~~md\n## 再割当前の完了記録\n${record}\n~~~`;
  const { path, text } = fixture(t, ticket.replace('## 再割当前の完了記録\n', `## 再割当前の完了記録\n\n${sample}\n`));
  assert.match(ok(append(path)), /追記しました/);
  assert.equal(readFileSync(path, 'utf8'), text.replace('後続 Dispatch: 未確認\n\n## 再開用メモ',
    `後続 Dispatch: 未確認\n${record}\n\n## 再開用メモ`));
});

test('入力は全欄に単一行の文字列と実 ID を要求する', (t) => {
  const { path } = fixture(t);
  for (const change of [{ acceptance: undefined }, { next: 3 }, { evidence: ' ' }, { report: ' 途中' },
    { acceptance: '合格\n## 偽' }, { next: '次\u2028手' }, { messageId: '未確認' }, { messageId: 'TBD' }, { messageId: 'message-id' }]) {
    rejected(append(path, { ...receipt, ...change }), /8項目|一行|不正な ID/);
    assert.equal(readFileSync(path, 'utf8'), ticket);
  }
});

test('Markdown と区切り文字を解釈させず、再送を照合できる', (t) => {
  const { path } = fixture(t);
  const input = { ...receipt, report: '<img src=x> ｜ 後続 Dispatch: [偽](https://example.test) &copy; www.example.test' };
  ok(append(path, input));
  const text = readFileSync(path, 'utf8');
  assert.match(text, /&#60;img src=x&#62; &#65372; 後続 Dispatch: &#91;偽&#93;/);
  assert.doesNotMatch(text, /<img|\[偽\]\(|&copy;|www\.example\.test|https:\/\//);
  assert.match(ok(append(path, input)), /記録済み/);
  assert.equal(readFileSync(path, 'utf8'), text);
});

test('票がシンボリックリンクなら読み書きしない', { skip: process.platform === 'win32' }, (t) => {
  const { path, folder } = fixture(t);
  const link = join(folder, 'link.md');
  symlinkSync(path, link);
  rejected(cli(link), /リンクではない/);
  rejected(append(link), /リンクではない/);
  assert.deepEqual(readdirSync(folder).sort(), ['TASK-test.md', 'link.md']);
  assert.equal(readFileSync(path, 'utf8'), ticket);
});

test('更新中は二重追記せず、ロック解除後の再試行を受け付ける', (t) => {
  const { path, folder } = fixture(t);
  const lock = `${path}.receipt.lock`;
  mkdirSync(lock);
  rejected(append(path), /更新中/);
  assert.equal(readFileSync(path, 'utf8'), ticket);
  assert.match(ok(cli(path)), /状態: active/);
  rmSync(lock, { recursive: true });
  ok(append(path));
  assert.deepEqual(readdirSync(folder), ['TASK-test.md']);
});

test('保存直前に原本が変更されたら上書きせず、改めて追記できる', (t) => {
  const { path, folder } = fixture(t);
  const preload = join(folder, 'change.cjs');
  writeFileSync(preload, `const fs = require('node:fs');
const flush = fs.fsyncSync;
fs.fsyncSync = (fd) => { flush(fd); fs.appendFileSync(process.argv[2], '\\n手動追記\\n'); };
require('node:module').syncBuiltinESMExports();`);
  const result = spawnSync(process.execPath, ['--require', preload, tool, path, '--append'],
    { encoding: 'utf8', input: JSON.stringify(receipt) });
  rejected(result, /保存前に票が変わりました/);
  assert.equal(readFileSync(path, 'utf8'), ticket + '\n手動追記\n');
  assert.deepEqual(readdirSync(folder).sort(), ['TASK-test.md', 'change.cjs']);
  ok(append(path));
  assert.match(readFileSync(path, 'utf8'), /手動追記\n$/);
});

test('JSON の同じキーに異なる値を指定した場合は追記しない', (t) => {
  const { path } = fixture(t);
  const input = JSON.stringify(receipt).replace('{', '{"messageId":"msg-2",');
  const result = spawnSync(process.execPath, [tool, path, '--append'], { encoding: 'utf8', input });
  rejected(result, /重複/);
  assert.equal(readFileSync(path, 'utf8'), ticket);
});

test('完了記録に未完成の行があれば追記を止める', (t) => {
  const { path, text } = fixture(t, ticket.replace('## 再開用メモ',
    '- Run / Task / Dispatch / 完了通知 ID: run-1 / task-1 / dispatch-2 / msg-2\n\n## 再開用メモ'));
  rejected(append(path), /既存の完了記録.*不正/);
  assert.equal(readFileSync(path, 'utf8'), text);
});

test('HTML ブロックの割当例やインデントしたコード行を照合に使わない', (t) => {
  const { path } = fixture(t);
  const partial = ticket.replace(/^- Run ID:.*$/m, '<div>\n- Run ID: run-1\n</div>');
  writeFileSync(path, partial);
  rejected(append(path), /Run ID 欄がない/);
  const code = ticket.replace('後続 Dispatch: 未確認\n', `後続 Dispatch: 未確認\n\n    ${record}\n`);
  writeFileSync(path, code);
  assert.match(ok(append(path)), /追記しました/);
});

test('実行中の書き手と同時に起動した書き手は更新できない', (t) => {
  const { path, folder } = fixture(t);
  const preload = join(folder, 'overlap.cjs');
  const outcome = join(folder, 'overlap.json');
  writeFileSync(preload, `const fs = require('node:fs');
const flush = fs.fsyncSync;
fs.fsyncSync = (fd) => {
  flush(fd);
  const { status, stderr } = require('node:child_process').spawnSync(process.execPath, process.argv.slice(1), {
    encoding: 'utf8', input: ${JSON.stringify(JSON.stringify(receipt))},
  });
  fs.writeFileSync(${JSON.stringify(outcome)}, JSON.stringify({ status, stderr }));
};
require('node:module').syncBuiltinESMExports();`);
  ok(spawnSync(process.execPath, ['--require', preload, tool, path, '--append'],
    { encoding: 'utf8', input: JSON.stringify(receipt) }));
  rejected(JSON.parse(readFileSync(outcome, 'utf8')), /更新中/);
  assert.match(ok(append(path)), /記録済み/);
  assert.equal(readFileSync(path, 'utf8').split(record).length, 2);
});
