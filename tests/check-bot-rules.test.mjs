import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const tool = new URL('../tools/check-bot-rules.mjs', import.meta.url);
const label = 'Bot に適用した規則版（SOUL）';
const template = 'templates/bot/SOUL.md';
const baseText = '# 架空の共通規則\n\n規則 A\n\n規則 B\n\n規則 C\n';
const newText = baseText.replace('規則 A', '新版 A');
const privateText = baseText.replace('規則 C', 'private-fixture-marker');
const row = (name, value) => `| ${name} | ${value} |\n`;
const table = (rows) => `# 架空の台帳\n\n| 項目 | 記入欄 |\n| --- | --- |\n${rows}`;

function fixture(t, { next = baseText, personal = privateText } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'check-bot-rules-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'distribution');
  const outside = join(dir, 'private fixture');
  const scratch = join(dir, 'scratch');
  for (const path of [join(repo, 'tools'), join(repo, 'templates', 'bot'), outside, scratch]) {
    mkdirSync(path, { recursive: true });
  }
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^git_/i.test(key)) delete env[key];
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'no-gitconfig'), TMPDIR: scratch, TEMP: scratch, TMP: scratch });
  const git = (...args) => {
    const result = spawnSync('git', args, { env, cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '--quiet', '--object-format=sha1');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  const tracked = join(repo, template);
  writeFileSync(tracked, baseText);
  git('add', '--', template);
  git('commit', '--quiet', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(tracked, next);
  git('add', '--', template);
  git('commit', '--quiet', '--allow-empty', '-m', 'new');
  const head = git('rev-parse', 'HEAD');
  const cli = join(repo, 'tools', 'check-bot-rules.mjs');
  copyFileSync(tool, cli);
  const project = join(outside, 'PROJECT fixture.md');
  const soul = join(outside, 'SOUL fixture.md');
  writeFileSync(project, table(row('OWC 配布物の取得版', head) + row(label, `\`${base}\``)));
  writeFileSync(soul, personal);
  const run = (args = ['--project', 'PROJECT fixture.md', '--soul', 'SOUL fixture.md'], overrides = {}) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: outside, env: { ...env, ...overrides }, encoding: 'utf8' });
  const snapshot = () => {
    const files = [project, soul, tracked, join(repo, '.git', 'index'), join(repo, '.git', 'HEAD')];
    return [git('rev-parse', 'HEAD'), ...files.map((path) => readFileSync(path))];
  };
  return { base, git, head, project, repo, run, scratch, snapshot, soul, tracked };
}

test('配布テンプレートが同じなら個人編集があっても操作不要', (t) => {
  const { run } = fixture(t);
  const result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^操作不要/);
  assert.equal(result.stderr, '');
});

test('新版と個人用が CRLF 正規化後に一致すれば操作不要', (t) => {
  const { run, tracked } = fixture(t, { next: newText, personal: newText.replaceAll('\n', '\r\n') });
  writeFileSync(tracked, newText.replaceAll('\n', '\r\n'));
  const result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^操作不要/);
  assert.match(result.stdout, /旧 3行 → 新 3行/);
});

test('新版の変更を反映済みなら独立した個人編集があっても操作不要', (t) => {
  const personal = privateText.replace('規則 A', '新版 A');
  const { run, scratch, snapshot } = fixture(t, { next: newText, personal });
  const before = snapshot();
  const result = run();
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^操作不要: 個人用の規則には新版テンプレートの変更がすでに反映されています。/);
  assert.match(result.stdout, /旧 3行 → 新 3行/);
  assert.equal(result.stdout.includes('private-fixture-marker'), false);
  assert.equal(result.stderr, '');
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(scratch), []);
});

test('独立した個人編集は要承認と公開テンプレートの変更行だけを返す', (t) => {
  const { run, scratch, snapshot, soul } = fixture(t, { next: newText });
  const before = snapshot();
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^要承認/);
  assert.match(result.stdout, /旧 3行 → 新 3行/);
  assert.equal(result.stderr, '');
  for (const forbidden of [soul, 'private-fixture-marker', 'private fixture', '規則 A', '新版 A']) {
    assert.equal(result.stdout.includes(forbidden), false);
  }
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(scratch), []);
});

test('同じ箇所の競合は内容やパスを出力せず保留', (t) => {
  const personal = baseText.replace('規則 A', 'private-conflict-marker');
  const { run, scratch, snapshot } = fixture(t, { next: newText, personal });
  const before = snapshot();
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^保留:.*競合/);
  assert.match(result.stdout, /旧 3行 → 新 3行/);
  assert.doesNotMatch(result.stdout, /private|<<<<<<</);
  assert.equal(result.stderr, '');
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(scratch), []);
});

function assertHold(result) {
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^保留/);
  assert.doesNotMatch(result.stdout, /private-fixture-marker|private fixture/);
  assert.equal(result.stderr, '');
}

test('取得版で補わず、規則版の欠落・重複・不正な SHA を保留', (t) => {
  const { base, git, head, project, run } = fixture(t);
  git('tag', '-a', '-m', 'tag', 'release-fixture', base);
  const tagObject = git('rev-parse', 'release-fixture');
  for (const rows of ['', row(label, base) + row(label, '未確認'), row(label, base) + row(label, base) + '| --- | --- |\n', ...[
    '', '未確認', base.slice(0, 12), 'HEAD', 'release-fixture', tagObject, '1'.repeat(40), `${base} note`, `${base} |`,
  ].map((value) => row(label, value))]) {
    writeFileSync(project, table(row('OWC 配布物の取得版', head) + rows));
    assertHold(run());
  }
});

test('実際の表にない規則版は拾わない', (t) => {
  const { base, project, run } = fixture(t);
  for (const content of [row(label, base), `\`\`\`md\n${table(row(label, base))}\`\`\`\n`, `<!--\n${table(row(label, base))}-->\n`]) {
    writeFileSync(project, content);
    assertHold(run());
  }
});

test('HTML の例示や境界が曖昧な台帳は保留', (t) => {
  const { base, project, run } = fixture(t);
  const ledger = table(row(label, base));
  for (const [description, content] of [
    ['pre', `<pre>\n${ledger}</pre>\n`],
    ['mixed case with multiline attributes', `  <PrE\n class="example"\n>\n${ledger}</pRe>\n`],
    ['unclosed HTML', `<PRE\n\n${ledger}`],
    ['other HTML block', `<div>\n${ledger}</div>\n`],
    ['opening tag after comment', `<!-- example\n--><pre>\n${ledger}</pre>\n`],
    ['comment marker in indented code', `    <!--\n<pre>\n-->\n\n${ledger}`],
    ['separate HTML and apparent ledger', `<details>example</details>\n\n${ledger}`],
    ['unclosed pre after invalid backtick opener', '```md`\n<pre>\n```\n\n' + ledger],
    ['multiline mixed-case pre after invalid backtick opener', '  ````md`extra\n<PrE\n class="example">\n````\n\n' + ledger],
    ['HTML in a backtick code sample', '```html\n<pre>example</pre>\n```\n\n' + ledger],
    ['HTML in a tilde code sample', '~~~html\n<PRE>example</PRE>\n~~~\n\n' + ledger],
  ]) {
    writeFileSync(project, content);
    const result = run();
    assert.equal(result.status, 2, description);
    assertHold(result);
  }
});

test('情報文字列にバッククォートがある開始フェンスは HTML がなくても保留', (t) => {
  const { base, project, run } = fixture(t);
  for (const [opening, closing] of [['```md`', '```'], ['   ```` `md`', '````']]) {
    writeFileSync(project, `${opening}\nsample\n${closing}\n\n${table(row(label, base))}`);
    assertHold(run());
  }
});

test('配布用の台帳テンプレートに適用版を記入すると比較できる', (t) => {
  const { base, project, run } = fixture(t);
  const distributed = readFileSync(new URL('../templates/workspace/PROJECT.md', import.meta.url), 'utf8');
  assert.ok(distributed.includes(row(label, '未確認')));
  const ledger = distributed.replace(row(label, '未確認'), row(label, `\`${base}\``));
  for (const prefix of ['', `<!--\n${table(row(label, base))}-->\n\n`, '````md\n```md`\n````\n\n', '~~~md`\nsample\n~~~\n\n']) {
    writeFileSync(project, prefix + ledger);
    assert.equal(run().status, 0);
  }
});

test('適用版のオブジェクトが欠けていても外部から取得しない', (t) => {
  const { base, git, repo, run } = fixture(t, { next: newText });
  const object = git('rev-parse', `${base}:${template}`);
  const objectPath = join(repo, '.git', 'objects', object.slice(0, 2), object.slice(2));
  rmSync(objectPath);
  git('config', 'remote.origin.url', 'file:///unavailable-rules-fixture');
  git('config', 'remote.origin.promisor', 'true');
  assertHold(run());
  assert.throws(() => readFileSync(objectPath), { code: 'ENOENT' });
  assert.throws(() => readFileSync(join(repo, '.git', 'FETCH_HEAD')), { code: 'ENOENT' });
});

test('不正・空・欠落の個人ファイルと無効な引数は保留', (t) => {
  const { run, soul } = fixture(t);
  for (const input of ['', ' \n\t', Buffer.from([0xc0, 0xaf]), 'text\0']) {
    writeFileSync(soul, input);
    assertHold(run());
  }
  rmSync(soul);
  assertHold(run());
  assertHold(run(['--project', 'PROJECT fixture.md', '--soul', '--project']));
});

test('ステージ済みまたは作業ツリーで変更されたテンプレートは保留', (t) => {
  const { git, run, tracked } = fixture(t);
  writeFileSync(tracked, `${baseText}dirty\n`);
  assertHold(run());
  git('add', '--', template);
  writeFileSync(tracked, baseText);
  assertHold(run());
});

test('実行ビットだけ異なるテンプレートも保留', { skip: process.platform === 'win32' }, (t) => {
  const { git, run, tracked } = fixture(t);
  git('config', 'core.filemode', 'true');
  chmodSync(tracked, 0o755);
  assertHold(run());
});

test('置換 ref または外部の Git 環境があってもスクリプト側のローカル実体を使う', (t) => {
  const { base, git, head, run } = fixture(t, { next: newText });
  git('replace', base, head);
  assert.equal(run(undefined, { GIT_NO_REPLACE_OBJECTS: '0', GIT_DIR: 'private fixture', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.worktree', GIT_CONFIG_VALUE_0: 'private fixture' }).status, 1);
});

test('挿入と削除の範囲は旧版と新版それぞれの行で表示', (t) => {
  const next = baseText.replace('規則 A\n', '規則 A\n挿入 1\n挿入 2\n').replace('規則 C\n', '');
  const { run } = fixture(t, { next, personal: baseText });
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /旧 3行の後（0行） → 新 4–5行/);
  assert.match(result.stdout, /旧 7行 → 新 8行の後（0行）/);
});
