import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../tools/doctor.mjs', import.meta.url));
const unix = { skip: process.platform === 'win32' };
const privateText = '/fictional/private/CUSTOMER-TOKEN';

function fixture(t, { badPath = false, ...env } = {}, prefix = 'doctor-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'cwd');
  mkdirSync(cwd);
  return {
    write(name, body) {
      const path = join(dir, name);
      writeFileSync(path, `#!/bin/sh\n${body}\n`);
      chmodSync(path, 0o755);
    },
    exists(name) {
      return existsSync(join(cwd, name));
    },
    overwrite(name, text) {
      writeFileSync(join(dir, name), text);
    },
    run(...args) {
      const path = badPath ? `${join(dir, 'not-a-directory')}${delimiter}${dir}` : dir;
      const result = spawnSync(process.execPath, [entry, ...args], {
        cwd, env: { PATH: path, ...env }, encoding: 'utf8', timeout: 20000,
      });
      assert.ifError(result.error);
      assert.equal(result.stderr, '');
      assert.equal(result.stdout.includes(privateText), false);
      assert.equal(result.stdout.includes(dir), false);
      return { code: result.status, text: result.stdout };
    },
  };
}

test('未検出の CLI だけに対応を案内し、Linux の orca は実行しない', unix, (t) => {
  const fake = fixture(t);
  fake.write('orca', 'exit 91');
  const result = fake.run();
  assert.deepEqual(result, { code: 1, text:
    'Git：未検出です。Git 2.50.0 以上の正式版を PATH に用意してください。\n' +
    'Orca：CLI をインストールし、PATH を確認してください。\n' +
    'Copilot：CLI をインストールし、PATH を確認してください。\n',
  });
});

test('--details は確認できた版の数値部分だけを表示する', unix, (t) => {
  const fake = fixture(t);
  fake.write('git', `[ "$*" = '--version' ] || exit 92\nprintf 'git version 2.50.1.windows.1\\r\\n'`);
  fake.write('orca-ide', `[ "$*" = '--version' ] || exit 92\nprintf '1.4.321\\n'`);
  fake.write('copilot', `[ "$*" = '--version' ] || exit 92\nprintf 'GitHub Copilot CLI 1.0.129\\n'`);
  const { text } = fake.run('--details');
  assert.match(text, /^Node\.js：\d+\.\d+\.\d+$/m);
  assert.match(text, /^Git：2\.50\.1$/m);
  assert.match(text, /^Orca：1\.4\.321$/m);
  assert.match(text, /^Copilot：1\.0\.129$/m);
});

test('Copilot のブランド付き版表示は先頭行だけを読む', unix, (t) => {
  const fake = fixture(t);
  fake.write('copilot', `printf "GitHub Copilot CLI 1.0.129.\\nRun 'copilot update' to check for updates.\\n"`);
  assert.match(fake.run('--details').text, /^Copilot：1\.0\.129$/m);
  fake.write('copilot', `printf 'GitHub Copilot CLI 1.0.129\\r\\n${privateText}\\r\\n'`);
  assert.match(fake.run('--details').text, /^Copilot：1\.0\.129$/m);
});

test('Copilot のブランドなし複数行や先頭以外の版表示は拒否する', unix, (t) => {
  const fake = fixture(t);
  for (const output of ['1.0.129\\nextra', 'intro\\nGitHub Copilot CLI 1.0.129.',
    '\\nGitHub Copilot CLI 1.0.129.\\nextra', 'GitHub Copilot CLI 1.0.129..\\nextra']) {
    fake.write('copilot', `printf '${output}\\n'`);
    assert.match(fake.run('--details').text, /^Copilot：応答形式が不正$/m);
  }
});

test('失敗と不正な版応答を区別し、生の標準出力・標準エラーを出さない', unix, (t) => {
  const fake = fixture(t);
  fake.write('git', `printf 'git version 2.50.1\\n${privateText}\\n'`);
  fake.write('orca-ide', `printf '${privateText}\\n' >&2; exit 93`);
  fake.write('copilot', `printf '1.0.129-${privateText}\\n'`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^Git：応答形式が不正$/m);
  assert.match(text, /^Orca：照会失敗$/m);
  assert.match(text, /^Copilot：応答形式が不正$/m);
  assert.doesNotMatch(text, /2\.50\.1|1\.0\.129|未導入/);
});

test('停止しない照会と過大な標準エラーを打ち切る', unix, (t) => {
  const fake = fixture(t);
  fake.write('git', 'exec /bin/sleep 6');
  fake.write('copilot', `printf '%0300000d' 0 >&2; printf '1.0.129\\n'`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^Git：照会失敗$/m);
  assert.match(text, /^Copilot：照会失敗$/m);
});

test('Doctor.cmd は Node.js の未検出と起動失敗を固定文で扱う', () => {
  const source = readFileSync(new URL('../Doctor.cmd', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /[^\x0a\x0d\x20-\x7e]/);
  assert.match(source, /NoDefaultCurrentDirectoryInExePath=1/);
  assert.match(source, /%%~\$PATH:N/);
  assert.match(source, /if not defined ORCA_NODE_EXE goto :node_unavailable/);
  assert.match(source, /"%ORCA_NODE_EXE%" "%~dp0tools\\doctor\.mjs" 2>nul/);
  assert.match(source, /:node_unavailable\r?\n@>&2 echo .*Node\.js.*PATH/);
  assert.match(source, /:invocation_failed\r?\n@>&2 echo .*Doctor\.cmd/);
  assert.doesNotMatch(source, /%\*|%[1-9]|\bcall\s/i);
});

test('Doctor.cmd の内部終了コードは起動エラーと要対応を区別する', unix, (t) => {
  const source = readFileSync(new URL('../Doctor.cmd', import.meta.url), 'utf8');
  assert.match(source, /if not "%ORCA_EXIT_CODE%"=="2" goto :invocation_failed/);
  const { code } = fixture(t, { OWC_DOCTOR_CMD: '1' }).run();
  assert.equal(code, 2);
});

test('実行ファイルが見つかっても起動できない場合は未検出と区別する', unix, (t) => {
  const fake = fixture(t);
  fake.write('copilot', '');
  fake.overwrite('copilot', '#!/fictional/unavailable/interpreter\n');
  const { text } = fake.run('--details');
  assert.match(text, /^Copilot：照会失敗$/m);
  assert.doesNotMatch(text, /^Copilot：未検出$/m);
});

test('Windows の Copilot shim には固定コマンドだけを渡す', () => {
  const source = readFileSync(entry, 'utf8');
  assert.match(source, /\['\/d', '\/v:off', '\/s', '\/c', '\.\\\\copilot\.cmd', '--version'\]/);
  assert.doesNotMatch(source, /shell:\s*true|process\.env\.ComSpec/i);
});

test('Windows の Copilot shim は記号を含む PATH 上でも --version だけで実行できる', {
  skip: process.platform !== 'win32',
}, (t) => {
  const fake = fixture(t, { SystemRoot: process.env.SystemRoot }, 'doctor-%UNSET% & !-');
  fake.overwrite('copilot.cmd', '@if not "%*"=="--version" exit /b 92\r\n@echo 1.0.129\r\n');
  assert.match(fake.run('--details').text, /^Copilot：1\.0\.129$/m);
});

test('Orca が未検出または起動失敗なら Skill は未確認とする', unix, (t) => {
  const fake = fixture(t);
  const check = () => {
    const { code, text } = fake.run('--details');
    assert.equal(code, 1);
    assert.match(text, /^orchestration Skill：未確認$/m);
    assert.doesNotMatch(text, /未導入/);
  };
  check();
  fake.write('orca-ide', '[ "$*" = "--version" ] && exit 93; : > skills-called');
  check();
  assert.equal(fake.exists('skills-called'), false);
});

function fakeOrca(fake, skills) {
  fake.write('orca-ide', `if [ "$#" = 1 ] && [ "$1" = '--version' ]; then printf '1.4.321\\n'; exit 0; fi
[ "$#" = 3 ] && [ "$1" = skills ] && [ "$2" = installed ] && [ "$3" = --json ] || exit 92
${skills}`);
}

function readyFixture(t) {
  const fake = fixture(t);
  fake.write('git', "printf 'git version 2.50.1\\n'");
  fake.write('copilot', "printf '1.0.129\\n'");
  return fake;
}

function skillReply(fake, envelope, code = 0) {
  fakeOrca(fake, `printf '%s\\n' '${JSON.stringify(envelope)}'; exit ${code}`);
}

test('正規の Skill 一覧で導入済みを確認できれば終了 0 と正常の一行を返す', unix, (t) => {
  const fake = readyFixture(t);
  skillReply(fake, { ok: true, result: { skills: [{ id: 'x', name: 'orchestration', path: privateText }] } });
  assert.deepEqual(fake.run(), { code: 0, text: '必要なツールと orchestration Skill を確認しました。\n' });
  const details = fake.run('--details');
  assert.equal(details.code, 0);
  assert.match(details.text, /^orchestration Skill：導入済み（版情報なし）$/m);
});

test('orchestration Skill が重複する一覧を不正な応答として扱う', unix, (t) => {
  const fake = readyFixture(t);
  skillReply(fake, { ok: true, result: { skills: [
    { id: 'x', name: 'orchestration', version: '1.2.3' },
    { id: 'y', name: 'orchestration', version: '4.5.6' },
  ] } });
  const action = 'orchestration Skill：対応する Orca の配布版か確認してください。';
  assert.deepEqual(fake.run(), { code: 1, text: `${action}\n` });
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.ok(text.split('\n').includes(action));
  assert.match(text, /^orchestration Skill：応答形式が不正$/m);
  assert.doesNotMatch(text, /未導入|導入済み|1\.2\.3|4\.5\.6/);
});

test('Skill の版は安全な数値形式だけを表示する', unix, (t) => {
  const fake = readyFixture(t);
  for (const [version, status] of [['1.2.3', '導入済み（1.2.3）'], [`1.2.3-${privateText}`, '導入済み（版情報なし）']]) {
    skillReply(fake, { ok: true, result: { skills: [{ id: 'x', name: 'orchestration', version }] } });
    const { code, text } = fake.run('--details');
    assert.equal(code, 0);
    assert.ok(text.split('\n').includes(`orchestration Skill：${status}`));
  }
});

test('正規の Skill 一覧に完全一致する名前がなければ docs/setup.md を案内する', unix, (t) => {
  const fake = readyFixture(t);
  for (const skills of [[], [{ id: 'orchestration', name: 'Orchestration' }, { id: 'y', name: 'orchestration-extra' }]]) {
    skillReply(fake, { ok: true, result: { skills } });
    assert.deepEqual(fake.run(), {
      code: 1, text: 'orchestration Skill：docs/setup.md を確認してください。\n',
    });
    assert.match(fake.run('--details').text, /^orchestration Skill：未導入$/m);
  }
});

test('不完全または矛盾する Skill 一覧を導入判定に使わない', unix, (t) => {
  const fake = readyFixture(t);
  const skill = { id: 'x', name: 'orchestration' };
  const result = { skills: [skill] };
  for (const envelope of [
    { result }, { ok: true }, { ok: true, result: [] }, { ok: true, result: { skills: {} } },
    { ok: true, result, error: { message: privateText } },
    { ok: true, result: { ...result, error: privateText } },
    ...[null, { name: 'orchestration' }, { id: 'other' }, { id: ' ', name: 'other' },
      { id: 'other', name: ' ' }, { id: 1, name: 'other' }].map(entry => ({ ok: true, result: { skills: [skill, entry] } })),
  ]) {
    skillReply(fake, envelope);
    const { code, text } = fake.run('--details');
    assert.equal(code, 1);
    assert.match(text, /^orchestration Skill：応答形式が不正$/m);
    assert.doesNotMatch(text, /未導入|導入済み/);
  }
  skillReply(fake, { ok: true, result }, 3);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^orchestration Skill：照会失敗$/m);
  assert.doesNotMatch(text, /未導入|導入済み/);
});

test('Skill の照会失敗では再確認を案内し、未導入とは表示しない', unix, (t) => {
  const fake = fixture(t);
  fakeOrca(fake, `: > skills-called; printf '${privateText}\\n' >&2; exit 93`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.equal(fake.exists('skills-called'), true);
  assert.match(text, /^orchestration Skill：照会失敗$/m);
  assert.doesNotMatch(text, /未導入/);
});

test('終了 0 でも不正な Skill 応答を信頼しない', unix, (t) => {
  const fake = fixture(t);
  fakeOrca(fake, `printf '%s\\n' '${privateText}'`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^orchestration Skill：応答形式が不正$/m);
  assert.doesNotMatch(text, /未導入/);
});

test('未知の引数を表示せず、外部照会の前に使用方法を案内する', unix, (t) => {
  const fake = fixture(t);
  fake.write('git', ': > git-called');
  assert.deepEqual(fake.run(privateText, '--details'), {
    code: 1, text: '使い方：node tools/doctor.mjs [--details]\n',
  });
  assert.equal(fake.exists('git-called'), false);
});

test('Skill のエラー封筒は終了 0 でも成功扱いしない', unix, (t) => {
  const fake = fixture(t);
  fakeOrca(fake, `printf '%s\\n' '{"ok":false,"error":{"message":"${privateText}"},"result":[]}'`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^orchestration Skill：照会失敗$/m);
  assert.doesNotMatch(text, /未導入/);
});

test('ディレクトリではない PATH 項目を飛ばす', unix, (t) => {
  const fake = fixture(t, { badPath: true });
  fake.overwrite('not-a-directory', '');
  fake.write('git', "printf 'git version 2.50.1\\n'");
  assert.match(fake.run('--details').text, /^Git：2\.50\.1$/m);
});

test('Skill コマンドの明示的な未対応応答は照会失敗と区別する', unix, (t) => {
  const fake = fixture(t);
  fakeOrca(fake, `printf '%s\\n' '{"ok":false,"error":{"code":"UNKNOWN_COMMAND","message":"${privateText}"}}'; exit 1`);
  const { code, text } = fake.run('--details');
  assert.equal(code, 1);
  assert.match(text, /^orchestration Skill：照会に未対応$/m);
  assert.doesNotMatch(text, /未導入/);
});

test('Doctor は Git が未対応のときだけ最低条件と版を案内する', unix, (t) => {
  const fake = fixture(t);
  fake.write('git', `printf 'git version 2.49.99.windows.1\\n'`);
  assert.match(fake.run().text, /Git：.*未対応.*2\.50\.0/);
  assert.match(fake.run('--details').text, /^Git：2\.49\.99（未対応）$/m);
  fake.write('git', `printf 'git version 2.50.0.windows.1\\n'`);
  assert.doesNotMatch(fake.run().text, /^Git：/m);
  assert.match(fake.run('--details').text, /^Git：2\.50\.0$/m);
});
