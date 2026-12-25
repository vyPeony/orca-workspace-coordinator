import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const source = new URL('../', import.meta.url);
const marker = 'fictional-private-marker';
const updateLabels = ['更新確認（--check）', '更新適用', '変更なし', '巻き戻し（--rollback）', 'main復帰', 'GitHub接続', 'cmd実行'];

function sandbox(t) {
  const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'owc-verify-integration-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const copy = join(temp, 'distribution');
  for (const name of ['dist', 'templates/workspace', 'tools/init.mjs', 'tools/verify.mjs', 'tools/update.mjs',
    'tools/distribution-lock.mjs', 'tools/git-prerequisite.mjs', 'tools/runtime.cjs']) {
    const from = new URL(name, source);
    if (existsSync(from)) cpSync(from, join(copy, name), { recursive: true });
  }
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  const journal = join(temp, 'journal');
  return {
    temp, copy, env,
    real(kind) {
      cpSync(new URL(`tools/verify-${kind}.mjs`, source), join(copy, 'tools', `verify-${kind}.mjs`));
    },
    stub(kind, body) {
      writeFileSync(join(copy, 'tools', `verify-${kind}.mjs`), `
        import { appendFileSync } from 'node:fs';
        const record = (value) => appendFileSync(${JSON.stringify(journal)}, JSON.stringify(value) + '\\n');
        record(['import', '${kind}']);
        ${body}
      `);
    },
    run(input = '', overrides = {}) {
      // 入口は専用コピー。任意処理はスタブ、ローカル Git、または CLI 未指定で試験する。
      const result = spawnSync(process.execPath, [join(copy, 'tools', 'verify.mjs')], {
        input, env: { ...env, ...overrides }, cwd: copy, encoding: 'utf8', timeout: 30_000,
      });
      assert.ifError(result.error);
      assert.equal(result.stderr, '');
      assert.ok(!result.stdout.includes(marker));
      assert.ok(!result.stdout.includes(temp));
      return result;
    },
    events() {
      return existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse) : [];
    },
  };
}

function report(result, code, stage) {
  assert.equal(result.status, code);
  assert.deepEqual(result.stdout.trimEnd().split(/\r?\n/u).slice(-4), [
    '版：不明', `操作段階：${stage}`, `終了コード：${code}`,
    `匿名化した症状：${code ? '確認に失敗した。' : '失敗なし。'}`,
  ]);
}

function updateStub(box, statuses = ['合格', '合格', '合格', '合格', '合格', '未実施', '未実施']) {
  box.stub('update', `export function verifyUpdate(...args) {
    record(['update', args]);
    return ${JSON.stringify(updateLabels)}.map((label, i) => ({ label, status: ${JSON.stringify(statuses)}[i] }));
  }`);
}

test('オフライン成功後に同じ画面で選択でき、Enter または EOF なら追加読込みしない', (t) => {
  const box = sandbox(t);
  updateStub(box);
  box.stub('readonly', 'throw new Error("fictional-private-marker");');
  box.stub('placement', 'throw new Error("fictional-private-marker");');
  for (const input of ['', '\n']) {
    const result = box.run(input);
    assert.match(result.stdout, /^再実行拒否：合格$/m);
    assert.match(result.stdout, /1=更新.*2=読取.*3=配置B.*4=配置C/u);
    report(result, 0, 'オフライン検証');
  }
  assert.deepEqual(box.events(), []);
});

test('1 は更新だけを動的に読み、通信と cmd は未実施に留める', (t) => {
  const box = sandbox(t);
  updateStub(box);
  const result = box.run('1\n\n');
  assert.match(result.stdout, /^更新確認（--check）：合格$/m);
  assert.match(result.stdout, /^GitHub接続：未実施\ncmd実行：未実施$/m);
  assert.deepEqual(box.events(), [['import', 'update'], ['update', []]]);
  report(result, 0, 'オフライン検証');
});

test('ローカル更新の実モジュールは入口経由でも5段階を完了する', (t) => {
  const box = sandbox(t);
  box.real('update');
  const result = box.run('1\n\n');
  assert.deepEqual(result.stdout.split(/\r?\n/u).filter((line) => updateLabels.includes(line.split('：')[0])),
    updateLabels.map((label, index) => `${label}：${index < 5 ? '合格' : '未実施'}`));
  report(result, 0, 'オフライン検証');
});

test('オフライン失敗中の番号は追加モジュールを読み込まない', (t) => {
  const box = sandbox(t);
  updateStub(box);
  const result = box.run('1\n\n', { PATH: '' });
  assert.doesNotMatch(result.stdout, /^追加検証：/m);
  assert.deepEqual(box.events(), []);
  report(result, 2, 'Git');
});

const readLabels = [
  'Copilot 版', 'Copilot Agent ヘルプ', 'Copilot 設定ヘルプ', 'Copilot 自動切替設定',
  'Worktree 初回照合', 'Orca 再起動後照合', 'Copilot モデル候補',
];
const readInputs = ['2', 'yes', 'C:/Trial/orca.exe', 'yes', 'C:/Trial/copilot.exe', 'yes',
  'C:/Trial/Client', `${marker}-x`, 'trial-selector-x',
  'C:/Trial/Server', 'trial-server', 'trial-selector-y'];
const script = (...lines) => [...lines, ''].join('\n');

function readonlyStub(box, failFirstModel = false) {
  box.stub('readonly', `let attempts = 0;
  export async function verifyReadOnly({ confirmRestart, confirmModels, ...options }) {
    record(['readonly', options]);
    const restart = await confirmRestart('${marker}');
    const models = options.modelId ? await confirmModels('${marker}') : false;
    record(['permissions', restart, models]);
    const modelFailure = ${failFirstModel} && ++attempts === 1;
    return ${JSON.stringify(readLabels)}.map((label, i) => ({ label,
      status: i === 6 && modelFailure ? '失敗' : i < 5 || (i === 5 && restart) || (i === 6 && models) ? '合格'
        : i === 6 && !options.modelId ? '未実施' : '本人確認', detail: '${marker}' }));
  }`);
}

test('読取の出所確認と架空台帳2件を渡し、再起動とモデル通信は別々に同意する', (t) => {
  const box = sandbox(t);
  readonlyStub(box);
  const result = box.run(script(...readInputs, 'trial-model', 'no', 'yes', ''));
  assert.match(result.stdout, /再起動.*yes/u);
  assert.match(result.stdout, /通信.*yes/u);
  assert.match(result.stdout, /^Orca 再起動後照合：本人確認$/m);
  assert.match(result.stdout, /^Copilot モデル候補：合格$/m);
  assert.match(result.stdout, /^手動確認：Orca 再起動後照合/m);
  assert.doesNotMatch(result.stdout, /^手動確認：Copilot モデル候補/m);
  assert.deepEqual(box.events(), [['import', 'readonly'], ['readonly', {
    selected: true, orca: { path: readInputs[2], confirmed: true }, copilot: { path: readInputs[4], confirmed: true },
    targets: [{ path: readInputs[6], repoId: readInputs[7], selector: readInputs[8] },
      { path: readInputs[9], repoId: readInputs[10], selector: readInputs[11] }], modelId: 'trial-model',
  }], ['permissions', false, true]]);
  report(result, 0, 'オフライン検証');
});

test('読取は承認拒否・台帳入力中の EOF で読み込まない', (t) => {
  const box = sandbox(t);
  readonlyStub(box);
  for (const input of ['2\nno\n\n', script(...readInputs.slice(0, 8))]) {
    const result = box.run(input);
    assert.match(result.stdout, /^読取：未実施$/m);
    report(result, 0, 'オフライン検証');
  }
  assert.deepEqual(box.events(), []);
});

test('読取の再起動確認で EOF ならモデル指定済みでも両同意を渡さない', (t) => {
  const box = sandbox(t);
  readonlyStub(box);
  const result = box.run(script(...readInputs, 'trial-model'));
  assert.deepEqual(box.events().at(-1), ['permissions', false, false]);
  assert.match(result.stdout, /^Copilot モデル候補：本人確認$/m);
  report(result, 0, 'オフライン検証');
});

for (const [reason, skippedIndex] of [['設定ヘルプ合格後の設定照会', 3], ['初回合格・再起動同意後の再照合', 5]]) {
  test(`読取は ${reason} が未実施の応答を拒否する`, (t) => {
    const box = sandbox(t);
    box.stub('readonly', `export async function verifyReadOnly({ confirmRestart }) {
      record(['restart', await confirmRestart()]);
      return ${JSON.stringify(readLabels)}.map((label, i) => ({ label,
        status: i === ${skippedIndex} || i === 6 ? '未実施' : '合格' }));
    }`);
    const result = box.run(script(...readInputs, '', 'yes', ''));
    assert.deepEqual(box.events(), [['import', 'readonly'], ['restart', true]]);
    assert.doesNotMatch(result.stdout, /^(?:読取：合格|Copilot 版：|Worktree 初回照合：)/m);
    assert.match(result.stdout, /^読取：失敗$/m);
    report(result, 2, '読取');
  });
}

const placementLabels = [
  '架空データの入力確認', 'X の直下構成と Git ルートの配置・ブランチ・HEAD',
  'Y の直下構成と Git ルートの配置・ブランチ・HEAD', 'X/Y の Client の実パスとブランチの分離',
  'Git 実効ルート・オブジェクト（設定は未照会）', 'Orca 画面', 'Worker の現在地・Dispatch',
  'C のツール履歴（全件一覧・対象外アクセスなし）・次の一手（X と一致）', '内部 RPC・実モデル・利用量',
];
const sha = 'a'.repeat(40);
const xInputs = ['/trial/X', '/trial/X/Client', 'trial-x', sha, 'l', '/trial/admin/.git', marker,
  '/trial/X/Server', 'trial-server', sha, 'n'];
const yInputs = ['/trial/Y', '/trial/Y/Client', 'trial-y', sha, 'n'];
const X = { root: xInputs[0], members: [
  { role: 'Client', path: xInputs[1], branch: xInputs[2], baseSha: sha, commonDir: xInputs[5], worktreeId: marker },
  { role: 'Server', path: xInputs[7], branch: xInputs[8], baseSha: sha },
] };
const Y = { root: yInputs[0], members: [{ role: 'Client', path: yInputs[1], branch: yInputs[2], baseSha: sha }] };

function placementStub(box, transform = 'return rows;') {
  box.stub('placement', `let attempts = 0;
    export function verifyPlacement(options) {
      record(['placement', options]);
      const b = options.scenario === 'B';
      const rows = ${JSON.stringify(placementLabels)}.map((label, i) => ({ label,
        status: ['合格', '合格', b ? '合格' : '未実施', b ? '合格' : '未実施',
          '本人確認', '本人確認', '本人確認', b ? '未実施' : '本人確認', '未実施'][i] }));
      ${transform}
    }`);
}

test('配置B は linked を含む X/Y、配置C は X だけを受け取り、続けて選べる', (t) => {
  const box = sandbox(t);
  placementStub(box);
  const result = box.run(script('3', 'yes', ...xInputs, ...yInputs, '4', 'yes', ...xInputs, ''));
  assert.equal(result.stdout.match(/^Y の共通親/mg)?.length, 1);
  assert.equal(result.stdout.match(/^手動確認：C のツール履歴/mg)?.length, 1);
  assert.doesNotMatch(result.stdout, /^内部 RPC・実モデル・利用量：合格$/m);
  assert.deepEqual(box.events(), [['import', 'placement'],
    ['placement', { scenario: 'B', confirmedFictional: true, X, Y }],
    ['placement', { scenario: 'C', confirmedFictional: true, X }]]);
  report(result, 0, 'オフライン検証');
});

test('失敗した配置B の再試行を見送っても、後から成功した更新・配置C は B の失敗を消さない', (t) => {
  const box = sandbox(t);
  updateStub(box);
  placementStub(box, `if (b) {
    rows[1].status = '失敗'; rows[2].status = '未実施'; rows[3].status = '未実施';
  } return rows;`);
  const result = box.run(script('1', '3', 'yes', ...xInputs, ...yInputs, '4', 'yes', ...xInputs, '3', 'no', '1', '4', ''));
  assert.match(result.stdout, /3=配置B（再試行）/u);
  assert.match(result.stdout, /^配置B：未実施$/m);
  assert.deepEqual(box.events().filter(([kind]) => kind !== 'import').map(([kind, args]) => args.scenario ?? kind),
    ['update', 'B', 'C']);
  report(result, 2, '配置B');
});

test('再同意して配置B だけを再試行し B の失敗を解消する', (t) => {
  const box = sandbox(t);
  updateStub(box);
  placementStub(box, `if (b && ++attempts === 1) {
    rows[3].status = '失敗';
  } return rows;`);
  const result = box.run(script('3', 'yes', ...xInputs, ...yInputs, '1', '3', 'yes', ...xInputs, ...yInputs, ''));
  assert.match(result.stdout, /^配置B：失敗$/m);
  assert.match(result.stdout, /^配置B：合格/m);
  assert.deepEqual(box.events().filter(([kind]) => kind !== 'import').map(([kind, args]) => args.scenario ?? kind),
    ['B', 'update', 'B']);
  report(result, 0, 'オフライン検証');
});

test('読取のモデル照会失敗は、再試行でモデル通信の同意を見送っても残る', (t) => {
  const box = sandbox(t);
  readonlyStub(box, true);
  const result = box.run(script(...readInputs, 'trial-model', 'no', 'yes', ...readInputs, 'trial-model', 'no', 'no', ''));
  assert.deepEqual(box.events().filter(([kind]) => kind === 'permissions'), [
    ['permissions', false, true], ['permissions', false, false],
  ]);
  assert.match(result.stdout, /^読取：失敗（前回の失敗は未解消）$/m);
  report(result, 2, '読取');
});

test('追加モジュール未導入を固定案内にし、既定の成功を保持する', (t) => {
  const box = sandbox(t);
  const result = box.run('1\n\n');
  assert.match(result.stdout, /^再実行拒否：合格$/m);
  assert.match(result.stdout, /^追加検証モジュールが見つかりません。$/m);
  assert.deepEqual(box.events(), []);
  report(result, 2, '更新');
});

test('不正な行数・ラベル・状態・実機合格の応答は一行も表示しない', (t) => {
  const box = sandbox(t);
  for (const transform of ['return rows.slice(0, -1);', `rows[3].label = '${marker}'; return rows;`,
    `rows[1].status = '${marker}'; return rows;`, "rows[5].status = '合格'; return rows;"]) {
    placementStub(box, transform);
    const result = box.run(script('3', 'yes', ...xInputs, ...yInputs, ''));
    assert.doesNotMatch(result.stdout, /^架空データの入力確認：|^Orca 画面：/m);
    report(result, 2, '配置B');
  }
});

const orcaOnlyPrompts = /^架空台帳 [12]：|^照会するモデル ID|^本人が Orca を再起動し|^モデル候補の照会は/m;

test('CLI 未導入は実行せず本人確認になり、台帳とモデルの入力を求めない', (t) => {
  const box = sandbox(t);
  box.real('readonly');
  const result = box.run(script('2', 'yes', '-', '-', ''));
  assert.doesNotMatch(result.stdout, orcaOnlyPrompts);
  assert.match(result.stdout, /^Copilot 版：本人確認$/m);
  assert.match(result.stdout, /^Worktree 初回照合：本人確認$/m);
  assert.match(result.stdout, /^Copilot モデル候補：未実施$/m);
  assert.match(result.stdout, /^読取：本人確認$/m);
  report(result, 0, 'オフライン検証');
});

test('Orca 未導入でも出所を確認した Copilot は単独で確認できる', (t) => {
  const box = sandbox(t);
  box.stub('readonly', `export function verifyReadOnly({ confirmRestart, confirmModels, ...options }) {
    record(['readonly', options]);
    return ${JSON.stringify(readLabels)}.map((label, i) => ({ label,
      status: i < 4 ? '合格' : i === 4 ? '本人確認' : '未実施' }));
  }`);
  const path = readInputs[4];
  const result = box.run(script('2', 'yes', '-', path, 'yes', ''));
  assert.doesNotMatch(result.stdout, orcaOnlyPrompts);
  assert.match(result.stdout, /^Copilot 版：合格$/m);
  assert.match(result.stdout, /^読取：本人確認$/m);
  assert.deepEqual(box.events(), [['import', 'readonly'], ['readonly', {
    selected: true, copilot: { path, confirmed: true }, targets: [],
  }]]);
  report(result, 0, 'オフライン検証');
});

test('実際の配置C は架空の既存 Git 管理ファイルを変えず、手動項目は合格にしない', (t) => {
  const box = sandbox(t);
  box.real('placement');
  const root = join(box.temp, 'X');
  const files = [];
  const inputs = ['4', 'yes', root];
  for (const role of ['Client', 'Server']) {
    const path = join(root, `架空 ${role}`);
    const git = join(path, '.git');
    const branch = `trial-${role}`;
    mkdirSync(join(git, 'objects'), { recursive: true });
    mkdirSync(join(git, 'refs', 'heads'), { recursive: true });
    const head = join(git, 'HEAD');
    const ref = join(git, 'refs', 'heads', branch);
    writeFileSync(head, `ref: refs/heads/${branch}\n`);
    writeFileSync(ref, `${sha}\n`);
    files.push(head, ref);
    inputs.push(path, branch, sha, 'n');
  }
  const snapshot = () => files.map((file) => {
    const { mtimeNs, ctimeNs, ino } = lstatSync(file, { bigint: true });
    return [mtimeNs, ctimeNs, ino, readFileSync(file)];
  });
  const before = snapshot();
  const result = box.run(script(...inputs, ''));
  assert.match(result.stdout, /^配置C：合格（ローカル照合のみ）$/m);
  assert.match(result.stdout, /^Orca 画面：本人確認$/m);
  assert.deepEqual(snapshot(), before);
  report(result, 0, 'オフライン検証');
});

const ptyUnavailable = process.platform !== 'linux' || !existsSync('/usr/bin/script') || !existsSync('/usr/bin/stty');
const optionalPrompt = /追加検証：[^\r\n]*\r\n/u;
const retryPrompt = /再試行できる番号：2=Git（空行で終了）\r\n/u;

function terminalSession(t, { copy, env }, overrides = {}) {
  // 起動直後の OS 側エコーを切り、検証ツール自身の表示だけを観察する。
  const child = spawn('/usr/bin/script', ['-qefc', '/usr/bin/stty -echo && exec "$OWC_TEST_NODE" "$OWC_TEST_VERIFY"', '/dev/null'], {
    cwd: copy, env: { ...env, ...overrides, SHELL: '/bin/sh', OWC_TEST_NODE: process.execPath, OWC_TEST_VERIFY: join(copy, 'tools', 'verify.mjs') },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const finished = once(child, 'close');
  const output = child.stdout.setEncoding('utf8')[Symbol.asyncIterator]();
  let pending = '';
  return {
    type: (text) => child.stdin.write(text),
    async through(expected) {
      let timer;
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${expected} が端末に表示されませんでした`)), 4_000);
      });
      try {
        while (true) {
          const match = expected.exec(pending);
          if (match) {
            const end = match.index + match[0].length;
            const result = pending.slice(0, end);
            pending = pending.slice(end);
            return result;
          }
          const chunk = await Promise.race([output.next(), deadline]);
          assert.equal(chunk.done, false, `${expected} の表示前に終了しました`);
          pending += chunk.value;
        }
      } finally { clearTimeout(timer); }
    },
    async exit(status) {
      for await (const chunk of output) pending += chunk;
      assert.deepEqual(await finished, [status, null]);
      return pending;
    },
  };
}

test('疑似端末の追加検証は番号の訂正を表示し、パス・ID・不正文字列を表示しない', { skip: ptyUnavailable, timeout: 8_000 }, async (t) => {
  const box = sandbox(t);
  const term = terminalSession(t, box);
  await term.through(optionalPrompt);
  term.type(`3${marker}4\r`);
  assert.match(await term.through(optionalPrompt), /^追加検証：/u);
  term.type('1');
  assert.equal(await term.through(/^1/u), '1');
  term.type('\x7f');
  assert.equal(await term.through(/^\x08 \x08/u), '\b \b');
  term.type('2');
  assert.equal(await term.through(/^2/u), '2');
  term.type('\r');
  await term.through(/Worker 起動はしません。[^\r\n]*\r\n/u);
  term.type('yes\r');
  assert.match(await term.through(/Orca 実行ファイルのローカル絶対パス[^\r\n]*\r\n/u), /^Orca 実行ファイル/u);
  term.type(`C:/Trial/${marker}3/orca.exe\r`);
  assert.match(await term.through(/Orca 実行ファイルの出所[^\r\n]*\r\n/u), /^Orca 実行ファイル/u);
  term.type('yes\r');
  assert.match(await term.through(/Copilot 実行ファイルのローカル絶対パス[^\r\n]*\r\n/u), /^Copilot 実行ファイル/u);
  term.type('-\r');
  assert.match(await term.through(/架空台帳 1：Worktree のローカル絶対パス：\r\n/u), /^架空台帳 1：Worktree/u);
  term.type('C:/Trial/Client\r');
  assert.equal(await term.through(/架空台帳 1：repoId：\r\n/u), '架空台帳 1：repoId：\r\n');
  term.type('4\r');
  assert.match(await term.through(/架空台帳 1：address\.worktree[^\r\n]*\r\n/u), /^架空台帳 1：address/u);
  // 非表示欄で Ctrl+U で消した値を、次の番号入力で Ctrl+Y しても表示・選択しない。
  term.type('3\x15\r');
  assert.match(await term.through(optionalPrompt), /^読取：未実施\r\n/u);
  term.type('\x19\r');
  assert.match(await term.through(/追加検証：[^\r\n]*\r\n|配置B：静止した/u), /^追加検証：/u);
  term.type('\r');
  assert.match(await term.exit(0), /^版：不明\r\n操作段階：オフライン検証\r\n終了コード：0\r\n/u);
  assert.deepEqual(box.events(), []);
});

test('疑似端末の再試行は表示中の番号だけを表示し、Enter で再試行・空行で終了する', { skip: ptyUnavailable, timeout: 8_000 }, async (t) => {
  const term = terminalSession(t, sandbox(t), { PATH: '' });
  await term.through(retryPrompt);
  term.type('1\r');
  assert.match(await term.through(retryPrompt), /^再試行できる番号：/u);
  term.type('2');
  assert.equal(await term.through(/^2/u), '2');
  term.type('\x08');
  assert.equal(await term.through(/^\x08 \x08/u), '\b \b');
  term.type('2');
  assert.equal(await term.through(/^2/u), '2');
  term.type('\r');
  assert.match(await term.through(retryPrompt), /^\r\nNode\.js：合格\r\nGit：失敗\r\n/u);
  term.type('\r');
  assert.match(await term.exit(2), /^版：不明\r\n操作段階：Git\r\n終了コード：2\r\n/u);
});
