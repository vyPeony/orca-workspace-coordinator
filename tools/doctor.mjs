import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import runtime from './runtime.cjs';
import { findGit, gitDiagnosis, gitVersionLimit, gitVersionTimeout, isolatedGitEnv } from './git-prerequisite.mjs';

const timeLimit = gitVersionTimeout;
const outputLimit = gitVersionLimit;
const failed = { kind: 'exited', code: null, stdout: '' };
const missing = { kind: 'missing' };

function find(names) {
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const dir = process.platform === 'win32' ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!isAbsolute(dir)) continue;
    for (const name of names) {
      const file = join(dir, name);
      if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
  }
}

function query(file, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const output = [];
    let size = 0;
    let settled = false;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    }
    function abort() {
      finish(failed);
      child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
    }
    function collect(chunk, save) {
      if (settled) return;
      size += chunk.length;
      if (size > outputLimit) abort();
      else if (save) output.push(chunk);
    }
    const timer = setTimeout(abort, timeLimit);
    child.stdout.on('data', (chunk) => collect(chunk, true));
    child.stderr.on('data', (chunk) => collect(chunk, false));
    child.stdout.on('error', abort);
    child.stderr.on('error', abort);
    child.on('error', () => finish(failed));
    child.on('close', (code) => {
      if (settled) return;
      let stdout = '';
      try {
        stdout = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(output));
      } catch {
        // 不正な UTF-8 は内容を捨て、空の応答と同様に扱う。
      }
      finish({ kind: 'exited', code, stdout });
    });
  });
}

function probe(name) {
  try {
    const windows = process.platform === 'win32';
    const names = windows ? [`${name}.exe`] : [name];
    if (windows && name === 'copilot') names.push('copilot.cmd');
    const file = find(names);
    if (!file) return () => missing;
    if (windows && file.endsWith('.cmd')) {
      const root = process.env.SystemRoot;
      if (!root || !isAbsolute(root)) return () => failed;
      // シェルには固定文字列だけを渡し、PATH の値をコマンド行に埋め込まない。
      return () => query(join(root, 'System32', 'cmd.exe'), ['/d', '/v:off', '/s', '/c', '.\\copilot.cmd', '--version'], {
        cwd: dirname(file), env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
      });
    }
    return (args) => query(file, args);
  } catch {
    return () => failed;
  }
}

async function main(args) {
  const nodeIssue = runtime.nodeIssue(process.version);
  if (nodeIssue) {
    console.log(nodeIssue);
    return 1;
  }
  if (args.length !== 0 && (args.length !== 1 || args[0] !== '--details')) {
    console.log('使い方：node tools/doctor.mjs [--details]');
    return 1;
  }
  const { diagnose, readVersion } = await import('../dist/doctor.mjs');
  const orca = probe(process.platform === 'linux' ? 'orca-ide' : 'orca');
  const version = ['--version'];
  const gitExecutable = findGit(process.cwd());
  const [Git, Orca, Copilot] = await Promise.all([
    gitExecutable ? query(gitExecutable, version, { env: isolatedGitEnv() }) : missing,
    orca(version), probe('copilot')(version),
  ]);
  const skills = readVersion('Orca', Orca) ? await orca(['skills', 'installed', '--json']) : undefined;
  const result = diagnose({
    'Node.js': { kind: 'exited', code: 0, stdout: process.version },
    Orca, Copilot,
  }, gitDiagnosis(Git), skills, args.length === 1);
  for (const line of result.lines) console.log(line);
  return result.code;
}

try {
  const code = await main(process.argv.slice(2));
  // CMD だけが使う 2 は、Node.js 自体の起動エラーと通常の診断結果を区別する。
  process.exitCode = code === 1 && process.env.OWC_DOCTOR_CMD === '1' ? 2 : code;
} catch {
  console.log('診断を実行できません。配布ファイルと Node.js を確認してください。');
  process.exitCode = 1;
}
