import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const labels = ['更新確認（--check）', '更新適用', '変更なし', '巻き戻し（--rollback）',
  'main復帰', 'GitHub接続', 'cmd実行'];
const rows = (...statuses) => labels.map((label, index) => ({ label, status: statuses[index] ?? '未実施' }));

test('ローカルの配布更新を五段階で検証し、実接続と cmd 実行は未実施にする', async () => {
  const { verifyUpdate } = await import('../tools/verify-update.mjs');
  assert.deepEqual(verifyUpdate(), rows('合格', '合格', '合格', '合格', '合格'));
});

async function withUpdater(t, source) {
  const root = mkdtempSync(join(tmpdir(), 'verify-update-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'tools');
  mkdirSync(dir);
  const tool = join(dir, 'verify-update.mjs');
  copyFileSync(new URL('../tools/verify-update.mjs', import.meta.url), tool);
  copyFileSync(new URL('../tools/update.mjs', import.meta.url), join(dir, 'real-update.mjs'));
  for (const name of ['distribution-lock.mjs', 'git-prerequisite.mjs', 'runtime.cjs']) {
    copyFileSync(new URL(`../tools/${name}`, import.meta.url), join(dir, name));
  }
  writeFileSync(join(dir, 'update.mjs'), `import { runUpdate as real } from './real-update.mjs';\n${source}`);
  return (await import(pathToFileURL(tool).href)).verifyUpdate;
}

test('版固定コマンドの通知がない更新確認は失敗する', async (t) => {
  const verifyUpdate = await withUpdater(t, `
    export function runUpdate(args, options) {
      return real(args, { ...options, output(line) {
        if (!line.startsWith('node ./tools/update.mjs --expect ')) options.output(line);
      } });
    }`);
  assert.deepEqual(verifyUpdate(), rows('失敗'));
});

test('正しい通知でも確認中に HEAD が変わった段階で停止する', async (t) => {
  const verifyUpdate = await withUpdater(t, `
    import { execFileSync } from 'node:child_process';
    export function runUpdate(args, options) {
      const result = real(args, options);
      if (args[0] === '--check') {
        execFileSync('git', ['update-ref', 'HEAD', 'FETCH_HEAD'], { cwd: options.cwd });
      }
      return result;
    }`);
  assert.deepEqual(verifyUpdate(), rows('失敗'));
});

test('更新で個人用台帳に差分が出た段階で停止する', async (t) => {
  const verifyUpdate = await withUpdater(t, `
    import { appendFileSync } from 'node:fs';
    import { dirname, join } from 'node:path';
    export function runUpdate(args, options) {
      return real(args, { ...options, output(line) {
        if (line.startsWith('更新しました。')) {
          appendFileSync(join(dirname(options.cwd), 'personal', 'Projects', 'TrialAtlas', 'PROJECT.md'), '架空の変更');
        }
        options.output(line);
      } });
    }`);
  assert.deepEqual(verifyUpdate(), rows('合格', '失敗'));
});

test('HEAD とブランチが正しくても結果の種別が異なると停止する', async (t) => {
  const verifyUpdate = await withUpdater(t, `
    export function runUpdate(args, options) {
      return real(args, { ...options, output(line) {
        options.output(line === '変更なし。' ? '架空の通知' : line);
      } });
    }`);
  assert.deepEqual(verifyUpdate(), rows('合格', '合格', '失敗'));
});

test('親の Git・Node 設定を無視し、試用領域を削除する', async (t) => {
  const { verifyUpdate } = await import('../tools/verify-update.mjs');
  const root = mkdtempSync(join(tmpdir(), '隔離 試用-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, 'external.gitconfig');
  const preload = join(root, 'external.cjs');
  writeFileSync(config, '[url "file:///nonexistent-fixture/"]\n\tinsteadOf = file://\n');
  writeFileSync(preload, 'throw new Error("unexpected external preload");');
  const pollution = { TMPDIR: root, TEMP: root, TMP: root, GIT_DIR: join(root, 'does-not-exist'),
    GIT_CONFIG_GLOBAL: config, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow',
    GIT_CONFIG_VALUE_0: 'never', GIT_ALLOW_PROTOCOL: '', NODE_OPTIONS: `--require="${preload}"` };
  const keys = Object.keys(pollution);
  const previous = keys.map((key) => process.env[key]);
  try {
    Object.assign(process.env, pollution);
    assert.deepEqual(verifyUpdate(), rows('合格', '合格', '合格', '合格', '合格'));
    assert.deepEqual(readdirSync(root).sort(), ['external.cjs', 'external.gitconfig']);
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});
