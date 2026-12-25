import { execFile } from 'node:child_process';
import { posix, win32 } from 'node:path';
import { evaluateCatalog } from '../dist/catalog.mjs';
import { readVersion } from '../dist/doctor.mjs';
import { isModelId, isSafeCell } from '../dist/init.mjs';

const labels = [
  'Copilot 版', 'Copilot Agent ヘルプ', 'Copilot 設定ヘルプ', 'Copilot 自動切替設定',
  'Worktree 初回照合', 'Orca 再起動後照合', 'Copilot モデル候補',
];
const [version, agents, configHelp, config, before, after, models] = labels;
const [pass, fail, skip, manual] = ['合格', '失敗', '未実施', '本人確認'];
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max &&
  value === value.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
const drivePath = (value) => /^[a-z]:[\\/](?![\\/])/i.test(value) && !/[<>"|?*:]/u.test(value.slice(2));
const unixPath = (value) => posix.isAbsolute(value) && !value.startsWith('//');
const absolute = (value) => text(value, 4096) && (drivePath(value) || unixPath(value));
const limits = Object.freeze({ shell: false, timeout: 5000, maxBuffer: 256 * 1024 });

function confirmedCli(cli, tool, native) {
  const path = cli?.path;
  if (cli?.confirmed !== true || !absolute(path)) return undefined;
  const windows = drivePath(path);
  if (native && windows !== (process.platform === 'win32')) return undefined;
  const name = windows ? win32.basename(path).toLowerCase() : posix.basename(path);
  if (windows ? name === `${tool}.exe` : name === tool || (tool === 'orca' && name === 'orca-ide')) return path;
}

/**
 * CLI は { path, confirmed: true }、対象は台帳の { path, repoId, selector } を 2 件。
 * worktree.id は入力不要。Orca の応答に含まれる場合は再起動前後で照合する。
 * 確認コールバックには固定の案内文を渡し、同期・非同期の true のみ受理する。
 * 実行器は (絶対パス, 引数配列, 制限) => { status, stdout, stderr?, error? } を返す。
 */
export async function verifyReadOnly({ selected, orca, copilot, targets, modelId, confirmRestart, confirmModels } = {}, run = execute) {
  const rows = new Map(labels.map((label) => [label, { label, status: skip, detail: '照会していません。' }]));
  const set = (label, status, detail) => rows.set(label, { label, status, detail });
  if (selected !== true) return [...rows.values()];

  const orcaPath = confirmedCli(orca, 'orca', run === execute);
  const copilotPath = confirmedCli(copilot, 'copilot', run === execute);
  const pair = approvedTargets(targets);
  if (copilotPath) await inspectCopilot(run, copilotPath, set);
  else for (const label of [version, agents, configHelp, config]) {
    set(label, manual, 'CLI の出所と絶対パスを本人が確認してください。');
  }
  const firstIds = orcaPath && pair ? await inspectTargets(run, orcaPath, pair) : undefined;
  if (!orcaPath) set(before, manual, 'CLI の出所と絶対パスを本人が確認してください。');
  else if (!pair) set(before, manual, '異なる架空のローカル Worktree 2 件を指定してください。');
  else if (!firstIds) {
    set(before, fail, '指定した Worktree を照合できませんでした。');
  } else {
    set(before, pass, '指定した Worktree 2 件が一致しました。');
    if (await confirmed(confirmRestart, '本人が Orca を再起動し、準備完了を確認しましたか。ツールは再起動しません。')) {
      if (await inspectTargets(run, orcaPath, pair, firstIds)) set(after, pass, '再起動後も指定した Worktree 2 件が一致しました。');
      else set(after, fail, '再起動後に指定した Worktree を照合できませんでした。');
    } else set(after, manual, '本人の再起動確認がないため再照合していません。');
    if (modelId !== undefined && rows.get(after).status !== fail) {
      if (!text(modelId, 256) || !isModelId(modelId)) set(models, manual, '確認するモデル ID を指定してください。');
      else if (!(await confirmed(confirmModels, 'モデル候補の照会は Copilot 側と通信する可能性があります。指定した 2 件を照会してよいですか。'))) {
        set(models, manual, '通信の許可がないためモデル候補を照会していません。');
      } else {
        const [status, detail] = await inspectModels(run, orcaPath, pair, modelId);
        set(models, status, detail);
      }
    }
  }
  return [...rows.values()];
}

function execute(executable, args, options) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, {
      ...options, windowsHide: true, encoding: 'buffer', killSignal: 'SIGKILL',
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^NODE_/i.test(key))),
    }, (error, stdout, stderr) => {
      if (error && !Number.isSafeInteger(error.code)) return reject(new Error());
      try {
        const utf8 = new TextDecoder('utf-8', { fatal: true });
        resolve({ status: error ? error.code : 0, stdout: utf8.decode(stdout), stderr: utf8.decode(stderr) });
      } catch { reject(new Error()); }
    });
    child.stdin?.end();
  });
}

async function query(run, executable, args) {
  try {
    const reply = await run(executable, args, limits);
    if (!reply || reply.error || !Number.isSafeInteger(reply.status)) return undefined;
    const { status, stdout, stderr = '' } = reply;
    if (typeof stdout === 'string' && typeof stderr === 'string' &&
        Buffer.byteLength(stdout) + Buffer.byteLength(stderr) <= limits.maxBuffer) {
      return { status, stdout, stderr };
    }
  } catch {
    // 生出力と実行エラーは報告に渡さない。
  }
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = (value) => record(value) && value.error == null &&
  (value.errors == null || (Array.isArray(value.errors) && value.errors.length === 0));
function json(reply) {
  try { return JSON.parse(reply?.stdout); }
  catch { return undefined; }
}

const repoIdPattern = /^[a-z0-9][a-z0-9._:@+-]{0,255}$/i;
const validRepoId = (value) => typeof value === 'string' && isSafeCell(value) && repoIdPattern.test(value);
const selectorPattern = /^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/u;
function approvedTargets(targets) {
  if (!Array.isArray(targets) || targets.length !== 2 || !record(targets[0]) || !record(targets[1])) return undefined;
  const pair = [targets[0], targets[1]].map(({ path, repoId, selector }) => ({ path, repoId, selector }));
  if (!pair.every(({ path, repoId, selector }) => absolute(path) && validRepoId(repoId) &&
      text(selector, 2048) && selectorPattern.test(selector))) return undefined;
  const [a, b] = pair;
  const key = (path) => drivePath(path) ? win32.normalize(path).replace(/\\+$/u, '').toLowerCase() :
    posix.normalize(path).replace(/\/+$/u, '');
  if (key(a.path) !== key(b.path) && a.repoId !== b.repoId && a.selector !== b.selector) return pair;
}

async function inspectTargets(run, executable, targets, previousIds) {
  const ids = [];
  for (const [index, { path, repoId, selector }] of targets.entries()) {
    const reply = await query(run, executable, ['worktree', 'show', '--worktree', selector, '--json']);
    const envelope = json(reply);
    if (reply?.status !== 0 || envelope?.ok !== true || !clean(envelope) || !clean(envelope.result)) return undefined;
    const wt = envelope.result.worktree;
    if (!clean(wt) || !clean(wt.address) || wt.path !== path || wt.repoId !== repoId ||
        wt.isArchived !== false || wt.isBare !== false ||
        wt.address.environment !== 'local' || wt.address.worktree !== selector ||
        (previousIds && wt.id !== previousIds[index])) return undefined;
    ids.push(wt.id);
  }
  return ids;
}

async function confirmed(callback, message) {
  try { return typeof callback === 'function' && (await callback(message)) === true; }
  catch { return false; }
}

const authenticationErrors = new Set(['not_authenticated', 'unauthenticated', 'authentication_required']);

// dist/catalog は空配列を非成功にする。正常に完了した空一覧だけ、照会失敗と区別する。
function emptyCatalog(status, envelope) {
  const result = envelope?.result;
  return status === 0 && envelope?.ok === true && clean(envelope) && clean(result) &&
    result.agent === 'copilot' && ['probe', 'live-session'].includes(result.origin) &&
    ['unavailable', 'listingInProgress', 'waitExpired'].every((key) => result[key] === undefined || result[key] === false) &&
    Array.isArray(result.models) && result.models.length === 0;
}

async function inspectModels(run, executable, targets, modelId) {
  for (const { selector } of targets) {
    const reply = await query(run, executable, ['agent', 'models', '--agent', 'copilot', '--worktree', selector, '--json']);
    const envelope = json(reply);
    if (reply && reply.status > 0 && envelope?.ok === false && record(envelope.error) &&
        authenticationErrors.has(envelope.error.code)) return [manual, 'モデル照会で未認証が明示されました。'];
    const outcome = evaluateCatalog(reply?.status, 'copilot', modelId, envelope);
    if (outcome === 'NOT_LISTED' || emptyCatalog(reply?.status, envelope)) return [fail, '指定したモデルの候補がありません。'];
    if (outcome !== 'LISTED') return [fail, 'モデル候補の照会に失敗しました。'];
  }
  return [pass, '両方のカタログに候補があります。モデルの固定は保証しません。'];
}

const configKey = 'continueOnAutoMode';
const helpHasPolicy = /(?<![\w-])(?:--)?(?:model-policy|modelPolicy)(?![\w-])/u;
const helpHasKey = /(?<![\w-])continueOnAutoMode(?![\w-])/u;
const unknownKey = /^Unknown configuration key: continueOnAutoMode\.?$/iu;
const unsetKey = /^continueOnAutoMode is not set\.?$/iu;
const readableHelp = (reply) => reply?.status === 0 && reply.stdout.trim() !== '' && reply.stderr.trim() === '';

async function inspectCopilot(run, executable, set) {
  const ask = (args) => query(run, executable, args);
  const reportedVersion = await ask(['--version']);
  const detectedVersion = reportedVersion && !reportedVersion.stderr.trim() && readVersion('Copilot', {
    kind: 'exited', code: reportedVersion.status, stdout: reportedVersion.stdout,
  });
  if (detectedVersion) set(version, pass, '版の応答形式を確認しました。');
  else set(version, fail, '版の照会に失敗しました。');

  const agentHelp = await ask(['help', 'agents']);
  if (!readableHelp(agentHelp)) set(agents, fail, 'Agent ヘルプの照会に失敗しました。');
  else if (helpHasPolicy.test(agentHelp.stdout)) set(agents, pass, 'ヘルプに表記があります。Orca が選んだ定義は未確認です。');
  else set(agents, manual, 'Agent ヘルプに表記がなく、対応は未確認です。');

  const help = await ask(['help', 'config']);
  const helpRead = readableHelp(help);
  if (!helpRead || !helpHasKey.test(help.stdout)) {
    if (!helpRead) set(configHelp, fail, '設定ヘルプの照会に失敗しました。');
    else set(configHelp, manual, '設定ヘルプに項目がなく、対応は未確認です。');
    set(config, skip, '対応を確認できないため設定値を照会していません。');
    return;
  }
  set(configHelp, pass, '設定ヘルプに対象の項目があります。');

  const value = await ask(['config', configKey]);
  const out = value?.stdout.trim();
  const err = value?.stderr.trim();
  const diagnostic = out && err ? '' : out || err || '';
  if (value?.status === 0 && !err && out === 'false') set(config, pass, '利用制限時の自動切替は無効です。モデルの固定は未確認です。');
  else if (value?.status === 0 && !err && out === 'true') set(config, manual, '利用制限時に自動切替が起こり得ます。固定前提では起動しないでください。');
  else if (value?.status > 0 && unknownKey.test(diagnostic)) set(config, manual, '設定照会の未対応が明示されました。');
  else if (value?.status === 1 && (unsetKey.test(diagnostic) ||
      (!out && !err && process.platform === 'linux' && !drivePath(executable) && detectedVersion === '1.0.129'))) {
    set(config, manual, '自動切替設定は未設定です。必要に応じて本人が確認してください。');
  } else set(config, fail, '設定値の照会に失敗しました。');
}
