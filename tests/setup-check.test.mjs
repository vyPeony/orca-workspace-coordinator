import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tool = fileURLToPath(new URL('../tools/check-setup.mjs', import.meta.url));
const bot = { id: 'example-bot', name: '架空の Bot', agent: 'copilot', paused: false };
const bots = (...rows) => JSON.stringify({ ok: true, result: { bots: rows } });
const botArgs = ['--bot', bot.id];
const skill = { id: 'example-skill', name: 'orchestration', sourceKind: 'native', sourceLabel: '架空の導入元', providers: ['agent-skills'] };
const skills = (...rows) => JSON.stringify({ ok: true, result: { skills: rows } });

function check(args, input, code, output) {
  const result = spawnSync(process.execPath, [tool, ...args], { input, encoding: 'utf8', timeout: 5000 });
  if (result.error) throw result.error;
  assert.equal(result.status, code);
  assert.equal(result.stdout, output);
  assert.equal(result.stderr, '');
}

test('一意なローカルの Copilot Bot が稼働中なら案内しない', () => {
  check(botArgs, `\ufeff${bots(bot)}\r\n`, 0, '');
});

test('ローカル Bot は不足している設定だけを画面で確認する', () => {
  for (const [agent, paused, expected] of [
    ['claude', false, 'Agent が GitHub Copilot か'],
    ['copilot', true, '一時停止中でないか'],
    ['claude', true, 'Agent が GitHub Copilot か、一時停止中でないか'],
  ]) {
    check(botArgs, bots({ ...bot, agent, paused }), 1, `Orca の画面で対象 Bot の${expected}確認してください。\n`);
  }
});

test('別 PC の Bot はサーバー情報を表示せず別 PC の画面へ案内する', () => {
  check(botArgs, bots({ ...bot, server: { name: '架空 PC', on: 'example-pc' } }), 1,
    '対象の Bot は別の PC にあります。その PC の Orca の画面で確認してください。\n');
});

test('完全一致しない ID や同一 ID の重複から Bot を選ばない', () => {
  const remote = { ...bot, server: { name: '架空 PC', on: 'example-pc' } };
  const output = '未確認：Orca の画面で対象の Bot を確認してください。\n';
  for (const input of [bots(), bots({ ...bot, id: 'EXAMPLE-BOT', name: bot.id }), bots(bot, bot), bots(bot, remote)]) {
    check(botArgs, input, 1, output);
  }
});

test('導入済みの Skill 検出と Agent による認識は区別する', () => {
  check(['--skill'], skills(skill), 0, '一覧で orchestration を検出しました。Agent が認識しているかは別途確認してください。\n');
});

test('Skill 名が完全一致しなければ公式手順の閲覧だけを案内する', () => {
  for (const input of [skills(), skills({ ...skill, name: 'Orchestration' })]) {
    check(['--skill'], input, 1, 'orca skills get orchestration --full\n');
  }
});

test('同名の Skill が複数あれば確認に止める', () => {
  check(['--skill'], skills(skill, { ...skill, id: 'example-other' }), 1,
    '未確認：Orca の画面で同名の Skill を確認してください。\n');
});

const invalid = '未確認：一覧を確認できません。\n';

test('不正な引数を受け付けない', () => {
  for (const args of [[], ['--bot'], ['--bot', ' '], ['--bot', '--skill'], ['--skill', 'example'], ['example']]) {
    check(args, bots(bot), 2, invalid);
  }
});

test('エラー応答や曖昧な結果から判定しない', () => {
  for (const envelope of [
    { ok: false, error: { message: '架空の失敗' }, result: { bots: [bot] } },
    { ok: true, error: '架空の失敗', result: { bots: [bot] } },
    { ok: true, result: { bots: [bot], error: '架空の失敗' } },
    { ok: true, result: { bots: [bot], skills: [] } },
    { ok: true, result: { bots: [bot], unreachable: [{ name: '架空 PC' }] } },
    { ok: true, bots: [bot] },
    { ok: 'true', result: { bots: [bot] } },
  ]) check(botArgs, JSON.stringify(envelope), 2, invalid);
});

test('対象以外の行も含め、必須項目の型が違えば判定しない', () => {
  for (const row of [null, { ...bot, id: 1 }, { ...bot, name: undefined }, { ...bot, agent: null },
    { ...bot, paused: 'false' }, { ...bot, server: null }, { ...bot, server: { name: '架空 PC' } }]) {
    check(botArgs, bots(bot, row), 2, invalid);
  }
  for (const row of [{ ...skill, id: 1 }, { ...skill, name: undefined }, { ...skill, sourceKind: null },
    { ...skill, sourceLabel: undefined }, { ...skill, providers: 'agent-skills' }, { ...skill, providers: [0] }]) {
    check(['--skill'], skills(row), 2, invalid);
  }
  check(['--skill'], bots(bot), 2, invalid);
});

test('正しい UTF-8 の JSON 1件以外を拒否する', () => {
  const json = bots(bot);
  for (const input of ['', '{', `${json}\n${json}`, `\ufeff\ufeff${json}`,
    Buffer.concat([Buffer.from(json.replace(bot.name, '')), Buffer.from([0xff])]),
    Buffer.from(json, 'utf16le')]) check(botArgs, input, 2, invalid);
});

test('同じオブジェクトのキーが重複するときは上書きで判定しない', () => {
  const json = bots(bot);
  check(botArgs, json.replace('"paused":false', '"paused":true,"pa\\u0075sed":false'), 2, invalid);
  check(botArgs, json.replace('"ok":true', '"ok":false,"ok":true'), 2, invalid);
  check(botArgs, bots({ ...bot, name: '{} "ok": false' }, { ...bot, id: 'example-other' }), 0, '');
});
