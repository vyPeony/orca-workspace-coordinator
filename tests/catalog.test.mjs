import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Synthetic unit fixtures only; not captured Orca responses.
const model = 'unit-fixture-model';
const args = ['copilot', model, '0'];
const cli = fileURLToPath(new URL('../tools/check-model.mjs', import.meta.url));
const row = { id: model, efforts: [] };
const result = { agent: 'copilot', origin: 'probe', models: [row] };
const envelope = { ok: true, result };
const withResult = (fields) => ({ ...envelope, result: { ...result, ...fields } });

function check(expected, input, argv = args) {
  const run = spawnSync(process.execPath, [cli, ...argv], {
    input: typeof input === 'string' || Buffer.isBuffer(input) ? input : JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.ifError(run.error);
  assert.equal(run.signal, null);
  assert.equal(run.stdout, `${expected}\n`);
  assert.equal(run.stderr, '');
  assert.equal(run.status, expected === 'LISTED' ? 0 : 1);
}

test('CLI lists both supported agents and origins, including one leading BOM', () => {
  check('LISTED', envelope);
  check('LISTED', '\ufeff' + JSON.stringify(withResult({
    agent: 'codex', origin: 'live-session', unavailable: false,
    listingInProgress: false, waitExpired: false,
  })), ['codex', model, '0']);
});

test('CLI rejects bad arguments and placeholders without echoing them', () => {
  for (const argv of [[], [...args, 'extra'], ['other', model, '0'],
    ['copilot', model, ''], ['copilot', model, '0.0'], ['copilot', model, ' 0'], ['copilot', model, '0\n'],
    ...['', ' ', ` ${model}`, 'example-model-id', 'EXAMPLE-MODEL-ID', '未確認', '<model-id>']
      .map((id) => ['copilot', id, '0'])]) {
    check('INVALID_ARGS', envelope, argv);
  }
  check('ORCA_EXIT_NONZERO', envelope, ['copilot', model, '1']);
  check('ORCA_EXIT_NONZERO', envelope, ['copilot', model, '-1']);
});

test('CLI requires exactly one JSON value', () => {
  for (const input of ['', ' \r\n\t', '\ufeff']) check('EMPTY_INPUT', input);
  for (const input of ['{', '{} {}', '\ufeff\ufeff', '\ufeff\ufeff{}', ' \ufeff{}', Buffer.from([0xff])]) {
    check('INVALID_JSON', input);
  }
});

test('pure evaluation rejects failed, ambiguous or incomplete responses', async () => {
  const { evaluateCatalog } = await import('../dist/catalog.mjs');
  const cases = [
    ['LISTED', { ...envelope, error: null, errors: [] }],
    ['INVALID_ENVELOPE', null],
    ['INVALID_ENVELOPE', []],
    ['ORCA_NOT_OK', { result }],
    ['ORCA_NOT_OK', { ok: 'true', result }],
    ['ORCA_NOT_OK', { ok: false, result }],
    ['ORCA_ERROR', { ...envelope, error: { models: [row] } }],
    ['ORCA_ERROR', { ...envelope, errors: ['unit failure'] }],
    ['ORCA_ERROR', withResult({ error: 'unit failure' })],
    ['ORCA_ERROR', withResult({ errors: ['unit failure'] })],
    ['AGGREGATE_RESULT', { ok: true, result: [result] }],
    ['INVALID_RESULT', { ok: true, result: null }],
    ['AGENT_MISMATCH', withResult({ agent: 'codex' })],
    ['INVALID_ORIGIN', withResult({ origin: 'cache' })],
    ['UNAVAILABLE', withResult({ unavailable: true })],
    ['UNAVAILABLE', withResult({ unavailable: 'false' })],
    ['LISTING_IN_PROGRESS', withResult({ listingInProgress: true })],
    ['WAIT_EXPIRED', withResult({ waitExpired: true })],
    ['INVALID_MODELS', withResult({ models: [] })],
    ['INVALID_MODELS', withResult({ models: null })],
    ...[null, { id: '' }, { id: ' unit-other ', efforts: [] },
      { id: 1, efforts: [] }, { id: 'unit-other' }, { id: 'unit-other', efforts: {} }]
      .map((badRow) => ['INVALID_MODELS', withResult({ models: [row, badRow] })]),
    ['DUPLICATE_MODEL_ID', withResult({ models: [row, row] })],
    ['NOT_LISTED', withResult({ models: [{ ...row, id: model.toUpperCase() }] })],
  ];
  for (const [expected, value] of cases) {
    assert.equal(evaluateCatalog(0, 'copilot', model, value), expected);
  }
});

test('CLI does not accept an error response that includes the requested model', () => {
  check('ORCA_NOT_OK', { ok: false, result });
  check('ORCA_ERROR', { ...envelope, error: { models: [row] } });
  check('AGGREGATE_RESULT', { ok: true, result: [result] });
  check('NOT_LISTED', envelope, ['copilot', model.toUpperCase(), '0']);
});

test('Codex の共通ルート照会にエラーがあれば候補を採用しない', () => {
  const error = { code: 'resource_server_mismatch' };
  const response = withResult({ agent: 'codex', error });
  check('ORCA_ERROR', response, ['codex', model, '0']);
  check('ORCA_EXIT_NONZERO', response, ['codex', model, '1']);
});

test('試験用モデルと Low は同じ候補行で照合し、他の候補から補わない', () => {
  const id = 'gpt-6-luna';
  const argv = ['codex', id, '0', '--effort', 'low'];
  const low = {value:'low',label:'Low'};
  const reply = efforts => withResult({agent:'codex',models:[{id,efforts},{id:model,efforts:[low]}]});
  check('LISTED', reply([low]), argv);
  check('EFFORT_NOT_LISTED', reply([{value:'medium',label:'Low'}]), argv);
  check('EFFORT_NOT_LISTED', reply([]), argv);
  check('ORCA_ERROR', {...reply([low]),error:{code:'resource_server_mismatch'}}, argv);
});
