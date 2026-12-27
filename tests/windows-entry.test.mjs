import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const sqlite = file => ['Setup.cmd','Dashboard.cmd','Trial.cmd'].includes(file);
const launchers = [
  ['Setup.cmd', String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\workspace.mjs" setup`],
  ['Dashboard.cmd', String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\workspace.mjs" dashboard --open`],
  ['Trial.cmd', String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\workspace-trial.mjs" --open`],
  ['Update.cmd', String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\update.mjs"`],
  ['Rollback.cmd', String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\update.mjs" --rollback`],
];

// CMD は実行せず、配布するランチャーの内容だけを検査する。
const readLauncher = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

for (const [file, entry] of launchers) {
  test(`${file}: 裸の node コマンドを使わず、引用済みパスと固定引数で起動する`, async () => {
    const source = await readLauncher(file);
    assert.doesNotMatch(source, /^\s*@?\s*(?:call\s+)?"?node(?:\.exe)?"?(?=\s|$)/im);
    const lines = source.split(/\r?\n/).map((line) => line.trim());
    assert.deepEqual(lines.filter((line) => /^"%ORCA_NODE_EXE%" .*\.mjs/i.test(line)), [entry]);
  });

  test(`${file}: CMD の初期化はローカルで行い、Node.js が使えなければ案内して止まる`, async () => {
    const source = await readLauncher(file);
    assert.doesNotMatch(source, /[^\x0a\x0d\x20-\x7e]/, 'BOM なしの ASCII が必要');
    const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const nodeIndex = lines.indexOf(entry);
    const preflight = lines.slice(0, nodeIndex - 1);
    assert.deepEqual(preflight, [
      '@setlocal EnableExtensions DisableDelayedExpansion',
      '@set "ERRORLEVEL="',
      '@set "NoDefaultCurrentDirectoryInExePath=1"',
      '@set "NODE_OPTIONS="',
      '@set "ORCA_NODE_EXE="',
      '@for %%N in (node.exe) do @for %%P in ("%%~$PATH:N") do @if not "%%~P"=="" if /i not "%%~fsP"=="%%~fsN" set "ORCA_NODE_EXE=%%~fP"',
      '@if not defined ORCA_NODE_EXE goto :node_unavailable',
      String.raw`@"%ORCA_NODE_EXE%" "%~dp0tools\runtime.cjs"${sqlite(file) ? ' sqlite' : ''} >nul 2>&1 || goto :node_unavailable`,
    ]);
    const unavailable = lines.slice(-4);
    assert.equal(unavailable[0], ':node_unavailable');
    assert.match(unavailable[1], /^@>&2 echo .*Node\.js.*PATH.*$/);
    assert.deepEqual(unavailable.slice(2), ['@pause', '@exit /b 1']);
  });

  test(`${file}: 起動・終了コード取得・pause・終了を同じ解析済みブロックに置く`, async () => {
    const lines = (await readLauncher(file)).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const nodeIndex = lines.indexOf(entry);
    const block = lines.slice(nodeIndex - 1, -4);
    // 更新で起動元のファイルが差し替わっても、終了処理を読み直さない。
    assert.deepEqual(block.slice(0, 4), [
      '@(',
      entry,
      'call set "ORCA_EXIT_CODE=%%errorlevel%%"',
      'setlocal EnableDelayedExpansion',
    ]);
    assert.match(block[4], /^if not "!ORCA_EXIT_CODE!"=="0" >&2 echo .+$/);
    assert.deepEqual(block.slice(5), ['pause', 'exit /b !ORCA_EXIT_CODE!', ')']);
    // CALL の再展開には終了コードだけを渡し、パスは渡さない。
    assert.deepEqual(lines.filter((line) => /\bcall\s/i.test(line)), ['call set "ORCA_EXIT_CODE=%%errorlevel%%"']);

    // 外部入力、追加コマンド、作業場所や設定の変更を許可しない。
    const messageLines = lines.filter((line) => line.includes(' echo '));
    assert.equal(messageLines.length, 2);
    for (const line of messageLines) assert.match(line, / echo [A-Za-z0-9. !-]+$/);
  });
}
const root = fileURLToPath(new URL('../', import.meta.url));

for (const [file] of [...launchers, ['Doctor.cmd']]) {
  test(`${file}: ESM を読む前に古い Node.js でも動く版検査を実行する`, async () => {
    const source = await readLauncher(file);
    const probe = source.indexOf(String.raw`"%ORCA_NODE_EXE%" "%~dp0tools\runtime.cjs"`);
    const entry = source.indexOf('.mjs"');
    assert.ok(probe !== -1 && probe < entry);
    assert.match(source, /runtime\.cjs" .*\|\| goto :node_unavailable/);
    assert.match(source, sqlite(file) ? /Node\.js 26\.0\.0/ : /Node\.js 22\.0\.0/);
  });
}

test('Node.js の版条件を CMD 用検査と直接 CLI で先に確認する', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'owc-runtime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const preload = join(dir, 'version.cjs');
  writeFileSync(preload, "Object.defineProperty(process, 'version', { value: process.env.FAKE_NODE_VERSION });\n");
  function run(version, tool, args) {
    const result = spawnSync(process.execPath, ['--require', preload, join(root, 'tools', tool), ...args], {
      cwd: dir, env: { ...process.env, PATH: '', HOME: dir, USERPROFILE: dir, FAKE_NODE_VERSION: version }, encoding: 'utf8', timeout: 5000,
    });
    assert.ifError(result.error);
    return { status: result.status, text: result.stdout + result.stderr };
  }
  for (const version of ['v21.99.99', 'v22.0.0-rc.1', 'private-version-output', '']) {
    for (const [tool, ...args] of [['runtime.cjs'], ['init.mjs'], ['update.mjs'],
      ['update.mjs', '--check'], ['update.mjs', '--rollback'], ['doctor.mjs', '--details']]) {
      const { status, text } = run(version, tool, args);
      assert.equal(status, 1, `${tool} ${args}`);
      if (tool !== 'runtime.cjs') assert.match(text, /Node\.js.*22\.0\.0/);
      assert.doesNotMatch(text, /private-version-output|非公開ルート|配布専用 Clone|Git：/);
    }
  }
  for (const version of ['v22.0.0', 'v23.1.0']) {
    assert.equal(run(version, 'runtime.cjs', []).status, 0);
    for (const tool of ['init.mjs', 'update.mjs']) assert.equal(run(version, tool, ['--help']).status, 0);
  }
});
