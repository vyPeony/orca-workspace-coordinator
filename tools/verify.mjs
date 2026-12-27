import { spawnSync } from 'node:child_process';
import { accessSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const local = (path) => isAbsolute(path) && (!windows || /^[a-z]:[\\/]/i.test(path));
const search = (process.env.PATH ?? '').split(delimiter).map((dir) => dir.replace(/^"(.*)"$/, '$1'))
  .filter((dir) => local(dir) && relative(process.cwd(), resolve(dir)) !== '');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:GIT_.*|NODE_.*|PATH|NoDefaultCurrentDirectoryInExePath)$/i.test(key))),
  PATH: search.join(delimiter),
  NoDefaultCurrentDirectoryInExePath: '1',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
  GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
};

function run(executable, args, { cwd, input = '' } = {}) {
  return spawnSync(executable, args, {
    cwd, input, env, encoding: 'utf8', windowsHide: true, shell: false,
    timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024,
  });
}

function git(args, cwd) {
  for (const dir of search) {
    let executable;
    try {
      executable = realpathSync.native(join(dir, windows ? 'git.exe' : 'git'));
      if (!local(executable) || !entry(executable)?.isFile() || dirname(executable) === process.cwd()) continue;
      accessSync(executable, constants.X_OK);
    } catch { continue; }
    return run(executable, args, { cwd });
  }
  throw new Error();
}
const distribution = fileURLToPath(new URL('../', import.meta.url));
const product = 'TrialAtlas';
const model = 'trial-local-model';
const names = ['試用 クライアント', '試用 サーバー'];
const documents = ['PROJECT.md', 'REPOSITORIES.md'];
const gitPrerequisite = new URL('./git-prerequisite.mjs', import.meta.url);
const assets = ['tools/init.mjs', 'tools/distribution-lock.mjs', 'dist/init.mjs', 'dist/catalog.mjs',
  ...documents.map((name) => `templates/workspace/${name}`)];

function demand(ok) {
  if (!ok) throw new Error();
}

function entry(path) {
  try { return lstatSync(path, { bigint: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function temporaryBase() {
  const temporary = tmpdir();
  demand(local(temporary));
  const base = realpathSync.native(temporary);
  const fromDistribution = relative(realpathSync.native(distribution), base);
  demand(local(base) && (isAbsolute(fromDistribution) || fromDistribution === '..' || fromDistribution.startsWith(`..${sep}`)));
  for (let dir = base;; dir = dirname(dir)) {
    demand(!entry(join(dir, '.git')) && !(entry(join(dir, 'HEAD')) &&
      (entry(join(dir, 'objects')) || entry(join(dir, 'commondir')))));
    if (dir === dirname(dir)) break;
  }
  return base;
}

function prepareCodex() {
  const root = mkdtempSync(join(temporaryBase(), 'owc-codex-'));
  const atlas = join(root, 'Atlas');
  mkdirSync(atlas);
  const expected = [];
  for (const name of ['Client', 'Server', 'Common']) {
    const repo = join(atlas, name);
    mkdirSync(repo);
    const checked = (...args) => {
      const result = git(args, repo);
      demand(!result.error && result.status === 0);
      return result.stdout.trim();
    };
    const branch = 'base-' + name.toLowerCase();
    checked('init', '--quiet', '--template=', '-b', branch);
    writeFileSync(join(repo, 'README.md'), '# Atlas ' + name + '\n', { flag: 'wx' });
    checked('add', '--', 'README.md');
    checked('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--quiet', '-m', 'Initialize ' + name);
    const sha = checked('rev-parse', 'HEAD');
    demand(/^[a-f0-9]{40}$/.test(sha) && checked('branch', '--show-current') === branch &&
      !checked('status', '--porcelain') && !checked('remote'));
    expected.push({ name, branch, sha });
  }
  writeFileSync(join(root, 'expected.json'), JSON.stringify(expected, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('準備完了（Orca・Codex 未実施）。登録する非 Git 親フォルダ：');
  console.log(atlas);
}

function fixture(withPrerequisites) {
  const root = mkdtempSync(join(temporaryBase(), 'owc-verify-'));
  const copy = join(root, 'distribution');
  const original = realpathSync.native(distribution);
  const files = withPrerequisites ? [...assets, 'tools/git-prerequisite.mjs', 'tools/runtime.cjs'] : assets;
  for (const name of files) {
    const file = join(original, name);
    demand(realpathSync.native(file) === file && entry(file)?.isFile());
    const target = join(copy, name);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
  const repos = names.map((name) => join(root, name));
  for (const repo of repos) {
    mkdirSync(repo);
    const result = git(['init', '--quiet', '--template='], repo);
    demand(!result.error && result.status === 0 && !result.stdout && !result.stderr);
    demand(entry(join(repo, '.git'))?.isDirectory());
  }
  const privateRoot = join(root, 'Private');
  const destination = join(privateRoot, 'Projects', product);
  const init = (args, lines) => run(process.execPath, [join(copy, 'tools', 'init.mjs'), ...args], {
    cwd: root, input: lines.join('\n') + '\n',
  });
  return { root, privateRoot, destination, repos, init, input: [privateRoot, product, model, ...repos, ''] };
}

function snapshot(root, omitPrivate = false) {
  const data = [];
  function visit(path) {
    const stat = entry(path);
    const folder = stat?.isDirectory();
    demand(data.length < 512 && (folder || (path !== root && stat?.isFile() && stat.nlink === 1n && stat.size <= 256n * 1024n)));
    const { dev, ino, mode, mtimeNs, ctimeNs } = stat;
    const times = path === root && omitPrivate ? [] : [mtimeNs, ctimeNs];
    data.push([relative(root, path), [dev, ino, mode, ...times].join(':'), folder ? null : readFileSync(path).toString('base64')]);
    if (folder) {
      for (const name of readdirSync(path).sort()) {
        if (!(omitPrivate && path === root && name === 'Private')) visit(join(path, name));
      }
    }
  }
  visit(root);
  return JSON.stringify(data);
}

function preview(context) {
  const before = snapshot(context.root);
  const result = context.init(['--dry-run'], context.input);
  demand(!result.error && result.status === 0 && !result.stderr);
  const [, body, ...extra] = result.stdout.split(`\nプレビュー: ${context.destination}\n\n--- PROJECT.md ---\n`);
  const end = '\nドライラン: 書き込みませんでした。\n';
  demand(!extra.length && body?.endsWith(end));
  const expected = body.slice(0, -end.length).split('\n\n--- REPOSITORIES.md ---\n');
  demand(expected.length === 2);
  checkContents(context, expected);
  demand(before === snapshot(context.root));
  return expected;
}

const code = (value) => `\`${value}\``;
const rows = (text) => text.split(/\r?\n/u).filter((line) => line.startsWith('|')).slice(2);

function checkContents({ repos, privateRoot, destination }, [project, repositories]) {
  const projectRows = rows(project);
  const fields = [
    ['`projectId`', code(product)], ['個人領域ルート（絶対パス）', code(privateRoot)],
    ['プロジェクト領域（絶対パス）', code(destination)],
    ['`workerModelId`（Worker 起動時の要求モデル ID の正本）', code(model)],
    ['モデルの固定が必須か（必須／不要）', '必須'], ['対象', names.map(code).join('、')],
    ['対象外', '上記以外のリポジトリ、Workspace、製品'],
    ['Bot に適用した規則版（SOUL）', '未適用'], ['適用した規則への手動差分の有無', '対象外'],
  ];
  demand(projectRows.length === fields.length + 1 && fields.every(([key, value]) => projectRows.includes(`| ${key} | ${value} |`)) &&
    projectRows.some((row) => /^\| OWC 配布物の取得版 \| 初期化ツール・台帳テンプレートの内容指紋（SHA-256）: `[a-f0-9]{64}` \|$/u.test(row)));
  demand(rows(repositories).join('\n') === repos.map((path, index) =>
    `| 未確認 | 未確認 | ${code(names[index])} | ${code(path)} | 未確認 | local | 未確認 | 未確認 | 未確認 |`).join('\n'));
}

function create({ root, privateRoot, destination, init, input }, expected) {
  demand(!entry(privateRoot));
  const before = snapshot(root, true);
  const result = init([], [...input, 'yes']);
  demand(!result.error && result.status === 0 && !result.stderr && result.stdout.endsWith('\n台帳2枚を作成しました。\n'));
  demand(before === snapshot(root, true));
  for (const [dir, children] of [[privateRoot, ['Projects']], [join(privateRoot, 'Projects'), [product]], [destination, documents]]) {
    demand(entry(dir)?.isDirectory() && readdirSync(dir).sort().join('\n') === children.join('\n'));
  }
  snapshot(privateRoot); // Reject links and unexpected types before reading the two files.
  documents.forEach((name, index) => demand(readFileSync(join(destination, name)).equals(Buffer.from(expected[index], 'utf8'))));
}

function refuse({ root, privateRoot, destination, init }) {
  const before = snapshot(root);
  const result = init([], [privateRoot, product]);
  demand(!result.error && result.status === 1 && !result.stdout.includes('Worker モデル ID:') &&
    result.stderr.startsWith(`初期化できません: 製品フォルダは既に存在します: ${destination}。上書き・統合はしません。`) &&
    before === snapshot(root));
}

function minimum(readVersion, tool, result, required) {
  const version = readVersion(tool, { kind: 'exited', code: result.status, stdout: result.stdout ?? '' });
  if (!version || /(?:^|\.)0\d/u.test(version) || result.error || result.stderr) return false;
  const parts = version.split('.').map(Number);
  const different = parts.findIndex((n, i) => n !== required[i]);
  return different === -1 || parts[different] > required[different];
}

function report(stage) {
  const failure = stage !== undefined;
  process.exitCode = failure ? 2 : 0;
  console.log('版：不明');
  console.log(`操作段階：${stage ?? 'オフライン検証'}`);
  console.log(`終了コード：${process.exitCode}`);
  console.log(`匿名化した症状：${failure ? '確認に失敗した。' : '失敗なし。'}`);
}

const labels = ['Node.js', 'Git', '初期化プレビュー', '台帳作成', '再実行拒否'];
const passed = '合格';
const failed = '失敗';
const skipped = '未実施';
const manual = '本人確認';
const outcomes = [passed, failed, skipped, manual];

const updateRows = [
  '更新確認（--check）', '更新適用', '変更なし', '巻き戻し（--rollback）', 'main復帰',
  'GitHub接続', 'cmd実行',
];

function checkedStates(result, expected, accepts) {
  demand(Array.isArray(result) && result.length === expected.length);
  return expected.map((label, index) => {
    const row = result[index];
    demand(row?.label === label);
    const { status } = row;
    demand(accepts(status, index));
    return status;
  });
}

async function update() {
  const { verifyUpdate } = await import('./verify-update.mjs');
  const states = checkedStates(verifyUpdate(), updateRows, (status, index) => index < 5
    ? [passed, failed, skipped].includes(status) : status === skipped);
  const firstFailure = states.indexOf(failed);
  demand(states.slice(0, firstFailure === -1 ? 5 : firstFailure).every((state) => state === passed) &&
    (firstFailure === -1 || states.slice(firstFailure + 1).every((state) => state === skipped)));
  updateRows.forEach((label, index) => console.log(`${label}：${states[index]}`));
  console.log('手動確認：GitHub 接続と cmd の動作は、このローカル検証では確認しません。');
  return firstFailure === -1 ? passed : failed;
}

// 入力の不成立と検証の失敗を区別し、本人が入力した値は表示しない。
const cancelled = Symbol('cancelled');
async function ask(lines, prompt, allowEmpty = false) {
  console.log(prompt);
  const { done, value } = await lines.next();
  if (done || (!allowEmpty && value === '') || value.length > 4096 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) throw cancelled;
  return value;
}

async function consent(lines, prompt) {
  return await ask(lines, `${prompt}（同意は yes、それ以外は見送り）`, true) === 'yes';
}

function showRows(labels, states, guidance) {
  labels.forEach((label, index) => {
    console.log(`${label}：${states[index]}`);
    if (states[index] === manual) console.log(`手動確認：${label} — ${guidance[index]}`);
  });
}

const readonlyRows = [
  'Copilot 版', 'Copilot Agent ヘルプ', 'Copilot 設定ヘルプ', 'Copilot 自動切替設定',
  'Worktree 初回照合', 'Orca 再起動後照合', 'Copilot モデル候補',
];
const readonlyGuidance = [
  '導入と実行ファイルの出所を確認してください。',
  '実行ファイルの出所とヘルプのモデル制御の記載を確認してください。',
  '実行ファイルの出所とヘルプの対象設定の記載を確認してください。',
  '自動切替設定の対応と値を確認し、固定を証明できない場合は Worker を起動しないでください。',
  'Orca の出所と架空の台帳2件の登録値を確認してください。',
  'Orca を手動で再起動して準備完了を確認してください。',
  'モデル ID と通信許可を確認してください。候補掲載はモデル固定の証明ではありません。',
];

async function readonly(lines, unresolved) {
  if (!(await consent(lines, '本人が操作し、Worker と同じホスト・ユーザー設定で隔離された架空のローカル Worktree 2件だけを読み取りますか。モデル照会・再起動は別確認で、モデル固定の証明や Worker 起動はしません。'))) return skipped;
  async function executable(tool) {
    const path = await ask(lines, `${tool} 実行ファイルのローカル絶対パス（Windows は ${tool.toLowerCase()}.exe、未導入は -、空行で中断）：`);
    if (path === '-') return undefined;
    if (!(await consent(lines, `${tool} 実行ファイルの出所を本人が確認しましたか。`))) throw cancelled;
    return { path, confirmed: true };
  }
  const orca = await executable('Orca');
  const copilot = await executable('Copilot');
  const targets = [];
  let modelId;
  if (orca) {
    for (const index of [1, 2]) {
      targets.push({
        path: await ask(lines, `架空台帳 ${index}：Worktree のローカル絶対パス：`),
        repoId: await ask(lines, `架空台帳 ${index}：repoId：`),
        selector: await ask(lines, `架空台帳 ${index}：address.worktree の local セレクター：`),
      });
    }
    modelId = (await ask(lines, '照会するモデル ID（任意、空行で照会しない）：', true)) || undefined;
  }
  const { verifyReadOnly } = await import('./verify-readonly.mjs');
  let restart = false;
  let models = false;
  const confirm = async (prompt) => {
    try { return await consent(lines, prompt); }
    catch (error) { if (error !== cancelled) throw error; return false; }
  };
  const result = await verifyReadOnly({
    selected: true, orca, copilot, targets, modelId,
    confirmRestart: async () => (restart = await confirm('本人が Orca を再起動し、準備完了を確認しましたか。ツールは再起動しません。')),
    confirmModels: async () => (models = modelId !== undefined && await confirm('モデル候補の照会は Copilot 側と通信する可能性があります。指定の2件を照会してよいですか。')),
  });
  const states = checkedStates(result, readonlyRows, (status, index) => {
    if ((index === 5 && !restart) || (index === 6 && !models)) return status === skipped || status === manual;
    return outcomes.includes(status);
  });
  demand(states.slice(0, 3).every((state) => state !== skipped) && states[4] !== skipped);
  demand(copilot || states.slice(0, 4).every((status) => status === manual));
  demand(states[2] !== passed || states[3] !== skipped);
  demand(orca || states[4] === manual);
  demand(states[4] === passed || states.slice(5).every((status) => status === skipped));
  demand(states[4] !== passed || !restart || states[5] !== skipped);
  demand(states[5] !== failed || states[6] === skipped);
  showRows(readonlyRows, states, readonlyGuidance);
  const pending = states.some((state, index) => unresolved.has(index) && state !== passed && state !== failed);
  states.forEach((state, index) => {
    if (state === passed) unresolved.delete(index);
    if (state === failed) unresolved.add(index);
  });
  if (pending) return { status: failed, pending: true };
  return states.includes(failed) ? failed : states.includes(manual) ? manual : passed;
}

const placementRows = [
  '架空データの入力確認', 'X の直下構成と Git ルートの配置・ブランチ・HEAD',
  'Y の直下構成と Git ルートの配置・ブランチ・HEAD', 'X/Y の Client の実パスとブランチの分離',
  'Git 実効ルート・オブジェクト（設定は未照会）', 'Orca 画面', 'Worker の現在地・Dispatch',
  'C のツール履歴（全件一覧・対象外アクセスなし）・次の一手（X と一致）', '内部 RPC・実モデル・利用量',
];
const placementGuidance = [
  '', '', '', '',
  '必要なら実効 Git ルートとオブジェクトを本人が確認してください。',
  'Orca の Repos / Source Control で配置と構成を確認してください。',
  '既存の記録で Worker の現在地と Dispatch の対応を確認してください。この検証では起動しません。',
  'X 票と次の一手が一致し、全件一覧や対象外アクセスがないことをツール履歴で確認してください。',
];

async function placement(lines, scenario) {
  const b = scenario === 'B';
  if (!(await consent(lines, `配置${scenario}：静止した隔離済みの架空ローカル ${b ? 'X/Y' : 'X'} だけを読み取りますか。リンク・共有ドライブは対象外で、作成・変更・Worker 起動はしません。`))) return skipped;
  async function workspace(name, roles) {
    const root = await ask(lines, `${name} の共通親（非 Git、ローカル絶対パス、末尾区切りなし）：`);
    const members = [];
    for (const role of roles) {
      const subject = `${name} の ${role}`;
      const member = {
        role, path: await ask(lines, `${subject}：直下の子のローカル絶対パス：`),
        branch: await ask(lines, `${subject}：期待ブランチの短名：`),
        baseSha: await ask(lines, `${subject}：事前に固定したベース SHA（小文字40/64桁）：`),
      };
      const kind = await ask(lines, `${subject}：通常の Git は n、linked worktree は l：`);
      if (kind === 'l') {
        member.commonDir = await ask(lines, `${subject}：共通 Git 管理域のローカル絶対パス：`);
        member.worktreeId = await ask(lines, `${subject}：worktrees 直下の管理名：`);
      } else if (kind !== 'n') throw cancelled;
      members.push(member);
    }
    return { root, members };
  }
  const options = { scenario, confirmedFictional: true, X: await workspace('X', ['Client', 'Server']) };
  if (b) options.Y = await workspace('Y', ['Client']);
  const { verifyPlacement } = await import('./verify-placement.mjs');
  const states = checkedStates(verifyPlacement(options), placementRows, (status, index) => {
    if (index >= 4 && index <= 6) return status === manual;
    if (index === 8 || (!b && (index === 2 || index === 3)) || (b && index === 7)) return status === skipped;
    if (index === 7) return status === manual || status === skipped;
    return [passed, failed, skipped].includes(status);
  });
  const automatic = states.slice(0, b ? 4 : 2);
  const ok = automatic.every((status) => status === passed);
  demand(ok || automatic.includes(failed));
  demand(b || states[7] === (states[0] === passed ? manual : skipped));
  showRows(placementRows, states, placementGuidance);
  return ok ? passed : failed;
}

async function optionalMenu(lines) {
  const unresolved = new Set(); // 読取の未解消失敗。入力値や生応答は保持しない。
  const options = [
    ['更新', update], ['読取', (io) => readonly(io, unresolved)],
    ['配置B', (io) => placement(io, 'B')], ['配置C', (io) => placement(io, 'C')],
  ];
  const states = options.map(() => skipped);
  while (true) {
    const choices = options.flatMap(([label], index) => states[index] === passed ? [] : [[`${index + 1}`, `${label}${states[index] === failed ? '（再試行）' : ''}`]]);
    console.log(`追加検証：${choices.map(([number, label]) => `${number}=${label}`).join('、') || '選択項目なし'}（更新はローカルのみ、空行で終了）`);
    const { done, value } = await lines.menu(choices);
    if (done || value === '') break;
    if (!/^[1-4]$/.test(value)) continue;
    const index = Number(value) - 1;
    const [label, run] = options[index];
    if (states[index] === passed) continue;
    let result;
    try { result = await run(lines); }
    catch (error) {
      if (error?.code === 'ERR_MODULE_NOT_FOUND') console.log('追加検証モジュールが見つかりません。');
      result = error === cancelled ? skipped : failed;
    }
    const status = result.status ?? result;
    if (status !== skipped) states[index] = status;
    const note = result.pending ? '（前回の失敗は未解消）' : index >= 2 && status === passed ? '（ローカル照合のみ）' : '';
    console.log(`${label}：${status}${note}`);
  }
  return options[states.indexOf(failed)]?.[0];
}

function display(states) {
  states.forEach((state, index) => console.log(`${labels[index]}：${state}`));
  console.log('Orca／Copilot／Worker：未実施');
  console.log('実ダブルクリック：本人確認');
  console.log('一時領域の同期先：本人確認');
}

function verifyInput() {
  const { stdin, stdout } = process;
  // readline 自体には出力を渡さず、パス・ID 等の入力履歴も残さない。
  const terminal = stdin.isTTY === true;
  const input = createInterface({ input: stdin, terminal, historySize: 0, crlfDelay: Infinity });
  const iterator = input[Symbol.asyncIterator]();
  const echo = terminal && stdout.isTTY === true;
  let activeMenu;
  let shown = '';
  let stopped = false;
  function menuDigit(value) {
    return !activeMenu || activeMenu.blocked ? undefined
      : activeMenu.options.find(([number]) => number === value)?.[0];
  }
  function render(digit = '') {
    if (!echo || digit === shown) return;
    if (shown) stdout.write('\b \b');
    if (digit) stdout.write(digit);
    shown = digit;
  }
  function finishMenu() {
    if (shown) stdout.write('\n');
    activeMenu = undefined;
    shown = '';
  }
  // 履歴とは別に readline が保持する切り取り値は、番号として表示も採用もしない。
  // 同じ行で Undo によって戻る場合もあるため、次の行まで無効にする。
  const rejectYank = (_, key) => {
    if (activeMenu && key?.name === 'y' && (key.ctrl || key.meta)) activeMenu.blocked = true;
  };
  // readline がこのチャンクを処理した後、候補と一致する1桁だけを表示する。
  // 連続した貼り付けの途中や、メニュー以外のプロンプトでは表示しない。
  const edited = () => { if (activeMenu) render(menuDigit(input.line)); };
  if (terminal) {
    stdin.on('keypress', rejectYank);
    if (echo) stdin.on('data', edited);
    input.on('line', (value) => {
      if (!activeMenu) return;
      activeMenu.selected = menuDigit(value);
      render(activeMenu.selected);
      finishMenu();
    });
    input.once('close', () => {
      stdin.off('keypress', rejectYank);
      stdin.off('data', edited);
      finishMenu();
    });
  }
  input.on('SIGINT', () => { stopped = true; input.close(); });
  const next = () => stopped ? { done: true } : iterator.next();
  return {
    next,
    async menu(options) {
      if (!terminal) return next();
      const menu = { options, blocked: input.line !== '', selected: undefined };
      activeMenu = menu;
      try {
        const result = await next();
        // 先行入力済み、または呼び戻した数字で検証を開始しない。
        return result.done || result.value === '' ? result : { done: false, value: menu.selected };
      } finally { finishMenu(); }
    },
    close: () => input.close(),
  };
}

async function main() {
  const prepare = process.argv.length === 3 && process.argv[2] === '--prepare-codex';
  demand(prepare || process.argv.length === 2);
  const { readVersion } = await import('../dist/doctor.mjs');
  const prerequisites = entry(fileURLToPath(gitPrerequisite)) ? await import(gitPrerequisite) : undefined;
  const states = labels.map(() => skipped);
  let context;
  let expected;
  function attempt(index) {
    try {
      if (index === 0) demand(minimum(readVersion, 'Node.js', { status: 0, stdout: process.version }, [22, 0, 0]));
      else if (index === 1) {
        const result = git(['--version']);
        if (prerequisites) {
          demand(!result.error && result.status === 0 && !result.stderr);
          const { status, action } = prerequisites.gitDiagnosis({ kind: 'exited', code: result.status, stdout: result.stdout });
          demand(!action && !/(?:^|\.)0\d/u.test(status));
        } else {
          demand(minimum(readVersion, 'Git', result, [2, 50, 0]));
        }
      } else {
        // A failed attempt is never reused; rebuild only the required dependencies.
        const fresh = !context;
        context ??= fixture(Boolean(prerequisites));
        if (index === 2 || fresh) expected = preview(context);
        if (index === 3 || (index === 4 && fresh)) create(context, expected);
        if (index === 4) refuse(context);
      }
      states[index] = passed;
    } catch {
      states[index] = failed;
      context = undefined;
    }
  }
  function progress() {
    for (let index = 2; index < states.length && states.slice(0, index).every((state) => state === passed); index++) {
      if (states[index] === skipped) attempt(index);
    }
    display(states);
  }

  attempt(0);
  attempt(1);
  if (prepare) {
    demand(!states.includes(failed));
    return prepareCodex();
  }
  progress();
  const lines = verifyInput();
  let optionalFailure;
  try {
    while (states.includes(failed)) {
      const choices = labels.flatMap((label, index) => states[index] === failed ? [[`${index + 1}`, label]] : []);
      console.log(`再試行できる番号：${choices.map(([number, label]) => `${number}=${label}`).join('、')}（空行で終了）`);
      const { done, value } = await lines.menu(choices);
      if (done || value === '') break;
      const index = Number(value) - 1;
      if (/^[1-5]$/.test(value) && states[index] === failed) {
        attempt(index);
        progress();
      }
    }
    if (!states.includes(failed)) optionalFailure = await optionalMenu(lines);
  } finally { lines.close(); }
  report(labels[states.indexOf(failed)] ?? optionalFailure);
}

try { await main(); }
catch {
  display(labels.map(() => skipped));
  report('起動');
}
