import { spawnSync } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import runtime from './runtime.cjs';

export const gitMinimum = '2.50.0';
export const gitVersionLimit = 256 * 1024;
export const gitVersionTimeout = 3000;

export function isolatedGitEnv(configGlobal = process.platform === 'win32' ? 'NUL' : '/dev/null') {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^git_/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: configGlobal,
    GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
    NoDefaultCurrentDirectoryInExePath: '1',
  };
}

export function findGit(cwd) {
  const current = realpathSync(cwd);
  const windows = process.platform === 'win32';
  for (const raw of (process.env.PATH ?? '').split(delimiter)) {
    const dir = windows ? raw.replace(/^"(.*)"$/, '$1') : raw;
    if (!isAbsolute(dir)) continue;
    try {
      if (!relative(current, realpathSync(dir))) continue;
      const file = realpathSync(join(dir, windows ? 'git.exe' : 'git'));
      if (!relative(current, dirname(file)) || !statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      // PATH 上の不足・アクセス不可の要素は表示しない。
    }
  }
}

export function gitDiagnosis(query) {
  const required = `Git ${gitMinimum} 以上の正式版を PATH に用意してください。`;
  if (query.kind === 'missing') return { status: '未検出', action: `未検出です。${required}` };
  if (query.code !== 0) return { status: '照会失敗', action: `照会失敗です。${required} CLI が正常に起動するか確認してください。` };
  const version = /^git version ([0-9]{1,8}[.][0-9]{1,8}[.][0-9]{1,8})(?:[.]windows[.][0-9]{1,8})?$/.exec(query.stdout.trim())?.[1];
  if (!version) return { status: '応答形式が不正', action: `応答形式を確認できません。${required}` };
  if (!runtime.isAtLeast(version, gitMinimum)) {
    return { status: `${version}（未対応）`, action: `${version} は未対応です。${required}` };
  }
  return { status: version };
}

export function requireGit(executable, flags, cwd, env) {
  let query = { kind: 'missing' };
  if (executable) {
    const result = spawnSync(executable, [...flags, '--version'], {
      cwd, env, encoding: 'utf8', windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
      timeout: gitVersionTimeout, killSignal: 'SIGKILL', maxBuffer: gitVersionLimit,
    });
    query = { kind: 'exited', code: result.error ? null : result.status, stdout: result.stdout };
  }
  const { action } = gitDiagnosis(query);
  if (action) throw new Error(`Git：${action}`);
}