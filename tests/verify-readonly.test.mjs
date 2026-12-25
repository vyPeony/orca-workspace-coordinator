import assert from 'node:assert/strict';
import test from 'node:test';

const orca = { path: '/opt/trial/bin/orca-ide', confirmed: true };
const copilot = { path: '/opt/trial/bin/copilot', confirmed: true };
const statuses = (rows) => Object.fromEntries(rows.map(({ label, status }) => [label, status]));

test('選択と CLI の本人確認には真偽値 true が必要で、暗黙の探索をしない', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  for (const options of [
    { selected: 'true', orca, copilot },
    { selected: true, orca: { ...orca, confirmed: 'yes' }, copilot: { ...copilot, path: 'copilot' } },
    { selected: true, orca: { ...orca, path: 'C:orca.exe' }, copilot: { ...copilot, path: '\\\\host\\bin\\copilot.exe' } },
    { selected: true, orca: { ...orca, path: 'C:\\bin\\orca.cmd' }, copilot: { ...copilot, path: '/opt/trial/bin/copilot\n' } },
  ]) {
    let count = 0;
    const rows = await verifyReadOnly(options, () => { count++; });
    assert.equal(count, 0);
    assert.equal(statuses(rows)['Copilot 版'], options.selected === true ? '本人確認' : '未実施');
    assert.ok(rows.every((row) => Object.keys(row).join() === 'label,status,detail'));
  }
});

const targets = [
  { path: 'C:\\Trial\\架空 Client', repoId: 'trial-client', selector: 'identity:wt2:local:Zmlyc3Q' },
  { path: 'D:\\Trial\\架空 Server', repoId: 'trial-server', selector: 'identity:wt2:local:c2Vjb25k' },
];
const windowsOrca = { path: 'C:\\Trial\\bin\\orca.exe', confirmed: true };
const enabled = { selected: true, orca: windowsOrca, targets };
const show = ({ selector }) => ['worktree', 'show', '--worktree', selector, '--json'];
const response = ({ path, repoId, selector }, extra = {}) => ({ status: 0, stdout: JSON.stringify({
  ok: true, result: { worktree: { path, repoId, id: `worktree::${selector}`, isArchived: false, isBare: false,
    address: { environment: 'local', worktree: selector }, ...extra } },
}) });

test('Windows の架空台帳 2 件を初回と本人再起動確認後に同じ限定 show で照合する', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  const calls = [];
  const supplied = targets.map((target) => ({ ...target }));
  const rows = await verifyReadOnly({ ...enabled, targets: supplied, confirmRestart: (message) => {
    assert.match(message, /本人.*Orca.*再起動/u);
    calls.push('confirmed');
    supplied[0].selector = 'identity:wt2:local:b3RoZXI';
    return true;
  } }, (bin, args, limits) => {
    assert.equal(bin, windowsOrca.path);
    assert.equal(limits.shell, false);
    assert.ok(limits.timeout <= 10_000 && limits.maxBuffer <= 256 * 1024);
    calls.push(args);
    return response(targets.find((item) => item.selector === args[3]));
  });
  assert.deepEqual(calls, [...targets.map(show), 'confirmed', ...targets.map(show)]);
  assert.equal(statuses(rows)['Worktree 初回照合'], '合格');
  assert.equal(statuses(rows)['Orca 再起動後照合'], '合格');
});

test('対象が重複・不正なら照会せず、再起動未確認または不一致を合格にしない', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  for (const change of [{ path: targets[0].path }, { repoId: targets[0].repoId },
    ...[undefined, 42, '-trial', 'trial/repo', 'trial\n', 'a'.repeat(257)].map((repoId) => ({ repoId })),
    { selector: targets[0].selector }, { selector: 'current' }, { selector: '--help' }]) {
    let count = 0;
    const rows = await verifyReadOnly({ ...enabled, targets: [targets[0], { ...targets[1], ...change }] }, () => { count++; });
    assert.equal(count, 0);
    assert.equal(statuses(rows)['Worktree 初回照合'], '本人確認');
  }
  for (const [confirmation, count, status] of [['true', 2, '本人確認'], [true, 3, '失敗']]) {
    const calls = [];
    const rows = await verifyReadOnly({ ...enabled, confirmRestart: async () => confirmation }, (_bin, args) => {
      const target = targets.find((item) => item.selector === args[3]);
      calls.push(args);
      return response(target, calls.length === 3 ? { id: 'trial::changed' } : {});
    });
    assert.equal(calls.length, count);
    assert.equal(statuses(rows)['Orca 再起動後照合'], status);
  }
});

for (const [field, change] of [
  ['repoId', { repoId: 'trial-replaced' }],
  ['path', { path: 'D:\\Trial\\移動 Server' }],
  ['selector', { address: { environment: 'local', worktree: 'identity:wt2:local:b3RoZXI' } }],
]) {
  for (const phase of ['初回', '再起動後']) {
    test(`${phase}の ${field} が台帳と異なれば失敗にする`, async () => {
      const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
      const calls = [];
      const rows = await verifyReadOnly({ ...enabled, confirmRestart: () => {
        calls.push('confirmed');
        return true;
      } }, (_bin, args) => {
        const target = targets.find((item) => item.selector === args[3]);
        calls.push(args);
        const mismatch = target === targets[1] && calls.includes('confirmed') === (phase === '再起動後');
        return response(target, mismatch ? change : {});
      });
      assert.equal(statuses(rows)['Worktree 初回照合'], phase === '初回' ? '失敗' : '合格');
      assert.equal(statuses(rows)['Orca 再起動後照合'], phase === '初回' ? '未実施' : '失敗');
      assert.deepEqual(calls, phase === '初回' ? targets.map(show) :
        [...targets.map(show), 'confirmed', ...targets.map(show)]);
    });
  }
}

test('worktree.id が前後とも返らなくても台帳が一致すれば合格にする', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  const rows = await verifyReadOnly({ ...enabled, confirmRestart: () => true }, (_bin, args) =>
    response(targets.find((item) => item.selector === args[3]), { id: undefined }));
  assert.equal(statuses(rows)['Worktree 初回照合'], '合格');
  assert.equal(statuses(rows)['Orca 再起動後照合'], '合格');
});

const modelId = 'trial/model';
const modelQuery = ({ selector }) => ['agent', 'models', '--agent', 'copilot', '--worktree', selector, '--json'];
const catalog = (ids) => ({ status: 0, stdout: JSON.stringify({ ok: true, result: {
  agent: 'copilot', origin: 'probe', models: ids.map((id) => ({ id, efforts: [], label: '試験用非公開' })),
} }) });

test('通信可能性を伝えた別確認が true のときだけ指定モデルを 2 件で照会する', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  for (const approval of [true, 'true', false, 'throw']) {
    const calls = [];
    const rows = await verifyReadOnly({ ...enabled, modelId, confirmModels: (message) => {
      assert.match(message, /通信/u);
      calls.push('model consent');
      if (approval === 'throw') throw new Error('試験用非公開');
      return approval;
    } }, (_bin, args) => {
      calls.push(args);
      return args[0] === 'agent' ? catalog([modelId]) : response(targets.find((t) => t.selector === args[3]));
    });
    const expected = [...targets.map(show), 'model consent'];
    if (approval === true) expected.push(...targets.map(modelQuery));
    assert.deepEqual(calls, expected);
    const row = rows.find(({ label }) => label === 'Copilot モデル候補');
    assert.equal(row.status, approval === true ? '合格' : '本人確認');
    if (approval === true) assert.match(row.detail, /固定.*保証しません/u);
    assert.equal(JSON.stringify(rows).includes('試験用非公開'), false);
  }
});

test('認証不足・候補なし・照会失敗を区別し、エラー内のモデル候補を採用しない', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  for (const [reply, detail] of [
    [{ status: 1, stdout: JSON.stringify({ ok: false, error: { code: 'not_authenticated', data: { models: [modelId] } } }) }, /未認証/u],
    [{ status: 1, stdout: JSON.stringify({ ok: false, error: { code: 'model_catalog_unavailable', message: '試験用非公開 not authenticated' } }) }, /照会に失敗/u],
    [catalog([]), /候補がありません/u], [catalog(['trial/other']), /候補がありません/u],
    [{ ...catalog([modelId]), status: 1 }, /照会に失敗/u],
    [{ status: 0, stdout: 'x'.repeat(256 * 1024 + 1) }, /照会に失敗/u],
    [{ status: 0, stdout: JSON.stringify({ ok: true, result: { agent: 'copilot', origin: 'probe', listingInProgress: true, models: [] } }) }, /照会に失敗/u],
  ]) {
    const rows = await verifyReadOnly({ ...enabled, modelId, confirmModels: async () => true }, (_bin, args) =>
      args[0] === 'agent' ? reply : response(targets.find((t) => t.selector === args[3])));
    const row = rows.find(({ label }) => label === 'Copilot モデル候補');
    assert.notEqual(row.status, '合格');
    assert.match(row.detail, detail);
    assert.equal(JSON.stringify(rows).includes('試験用非公開'), false);
    assert.equal(JSON.stringify(rows).includes(modelId), false);
  }
});

const configKey = 'continueOnAutoMode';
const localCheck = { selected: true, copilot };
const cliText = (stdout, status = 0, stderr = '') => ({ status, stdout, stderr });

test('Copilot は版・ヘルプ・1 キーの読取りを別の固定コマンドで判定する', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  const calls = [];
  const outputs = [cliText('GitHub Copilot CLI 1.0.129.\n試験用非公開'), cliText('  --model-policy <value>'),
    cliText(`  ${configKey}  boolean`), cliText('false\r\n')];
  const rows = await verifyReadOnly(localCheck, (bin, args) => {
    assert.equal(bin, copilot.path);
    calls.push(args);
    return outputs.shift();
  });
  assert.deepEqual(calls, [['--version'], ['help', 'agents'], ['help', 'config'], ['config', configKey]]);
  assert.ok(rows.slice(0, 4).every(({ status }) => status === '合格'));
  assert.equal(JSON.stringify(rows).includes('試験用非公開'), false);
  assert.equal(JSON.stringify(rows).includes('1.0.129'), false);
});

test('Copilot 設定の未設定、未対応、照会失敗、自動切替ありを区別する', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  const supported = cliText(configKey);
  for (const [help, value, version, status, detail] of [
    [supported, cliText('', 1), '1.0.129', process.platform === 'linux' ? '本人確認' : '失敗',
      process.platform === 'linux' ? /未設定/u : /照会に失敗/u],
    [supported, cliText('', 1, `${configKey} is not set`), '1.0.130', '本人確認', /未設定/u],
    [supported, cliText('', 1), '1.0.130', '失敗', /照会に失敗/u],
    [supported, cliText('', 1, '試験用非公開'), '1.0.129', '失敗', /照会に失敗/u],
    [supported, cliText('', 1, `Unknown configuration key: ${configKey}`), '1.0.129', '本人確認', /未対応/u],
    [supported, cliText('true'), '1.0.129', '本人確認', /自動切替/u],
    [supported, { status: null, error: new Error('試験用非公開'), stdout: '' }, '1.0.129', '失敗', /照会に失敗/u],
    [cliText(`${configKey}Other`), null, '1.0.129', '未実施', /対応を確認できない/u],
    [cliText('試験用非公開', 1), null, '1.0.129', '未実施', /対応を確認できない/u],
  ]) {
    let calls = 0;
    const outputs = [cliText(version), cliText('agents help'), help, value];
    const rows = await verifyReadOnly(localCheck, () => outputs[calls++]);
    const row = rows.find(({ label }) => label === 'Copilot 自動切替設定');
    assert.equal(row.status, status);
    assert.match(row.detail, detail);
    assert.equal(statuses(rows)['Copilot 設定ヘルプ'], help === supported ? '合格' : help.status === 0 ? '本人確認' : '失敗');
    assert.equal(calls, value === null ? 3 : 4);
    assert.equal(JSON.stringify(rows).includes('試験用非公開'), false);
  }
});

test('出力の合計が制限を超えた show は失敗し、以後の照会と確認をしない', async () => {
  const { verifyReadOnly } = await import('../tools/verify-readonly.mjs');
  let calls = 0;
  const rows = await verifyReadOnly({ ...enabled, modelId,
    confirmRestart: () => { calls += 100; return true; }, confirmModels: () => { calls += 100; return true; },
  }, () => {
    calls++;
    const reply = response(targets[0]);
    return { ...reply, stdout: reply.stdout.padEnd(150 * 1024, ' '), stderr: 'x'.repeat(150 * 1024) };
  });
  assert.equal(calls, 1);
  assert.equal(statuses(rows)['Worktree 初回照合'], '失敗');
  assert.equal(statuses(rows)['Orca 再起動後照合'], '未実施');
  assert.equal(statuses(rows)['Copilot モデル候補'], '未実施');
});
