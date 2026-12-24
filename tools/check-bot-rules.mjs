import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const template = 'templates/bot/SOUL.md';
const appliedField = 'Bot に適用した規則版（SOUL）';
const maxBytes = 4 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
class Hold extends Error {}
const hold = (message) => { throw new Hold(message); };

function argumentsFor(args) {
  const paths = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const [flag, path] = [args[i], args[i + 1]];
    if (!['--project', '--soul'].includes(flag) || paths.has(flag) || !path || path.startsWith('--')) {
      hold('使い方: node tools/check-bot-rules.mjs --project PROJECT.md --soul SOUL.md');
    }
    paths.set(flag, path);
  }
  if (paths.size !== 2) hold('使い方: node tools/check-bot-rules.mjs --project PROJECT.md --soul SOUL.md');
  return [paths.get('--project'), paths.get('--soul')];
}

function text(buffer) {
  if (buffer.length > maxBytes) hold('比較対象のファイルが大きすぎます。');
  const normalized = decoder.decode(buffer).replaceAll('\r\n', '\n');
  if (!normalized.trim() || /[\x00-\x08\x0b-\x1f\x7f]/u.test(normalized)) hold('有効な空でない UTF-8 のテキストが必要です。');
  return normalized;
}

function readText(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > maxBytes) hold('比較対象には通常のテキストファイルが必要です。');
  return text(readFileSync(path));
}

function ledgerLines(project) {
  let fence;
  let comment = false;
  return project.split('\n').map((line) => {
    // フェンスやコメントの境界に頼らず、複数行のタグの先頭も保留する。
    if (/<(?:\/?[a-z]|\?|!(?!--))/i.test(line)) hold('HTML を含む台帳では適用した規則版を確認できません。');
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return '';
    }
    if (comment) {
      if (line.includes('-->')) comment = false;
      return '';
    }
    if (marker) {
      if (marker[1][0] === '`' && marker[2].includes('`')) hold('台帳に不正なバッククォートのコードフェンスがあります。');
      fence = marker[1];
      return '';
    }
    const opening = line.lastIndexOf('<!--');
    if (opening !== -1 && !line.includes('-->', opening)) comment = true;
    return /^ {0,3}<!--/.test(line) ? '' : line;
  });
}

function appliedVersion(project, length) {
  const rows = [];
  const twoCells = /^ {0,3}\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/;
  const separator = /^ {0,3}\|\s*:?-+:?\s*\|\s*:?-+:?\s*\|\s*$/;
  const row = /^ {0,3}\|\s*([^|]+?)\s*\|/;
  const lines = ledgerLines(project);
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 配布台帳の 2 列の表だけを対象にする。例示コードや表の外の行は拾わない。
    if (!inTable && twoCells.test(line) && separator.test(lines[i + 1] ?? '')) {
      inTable = true;
      i++;
      continue;
    }
    if (!/^ {0,3}\|/.test(line)) inTable = false;
    if (inTable && row.exec(line)?.[1] === appliedField) rows.push(twoCells.exec(line)?.[2]);
  }
  if (rows.length !== 1) hold('台帳に「Bot に適用した規則版（SOUL）」が一つ必要です。');
  const fullOid = new RegExp(`^([0-9a-fA-F]{${length}})$|^\x60([0-9a-fA-F]{${length}})\x60$`);
  const match = fullOid.exec(rows[0] ?? '');
  if (!match) hold('適用した規則版には完全なコミット SHA が必要です。');
  return (match[1] ?? match[2]).toLowerCase();
}

function localGit(cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^git_/i.test(key)));
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
  });
  const run = (args, accept = (status) => status === 0, capture = true) => {
    const { error, status, stdout } = spawnSync('git', [
      '--no-pager', '--no-optional-locks', '--no-replace-objects',
      '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...args,
    ], { cwd, env, windowsHide: true, maxBuffer: maxBytes, stdio: ['ignore', capture ? 'pipe' : 'ignore', 'ignore'] });
    // 上限を超えた統合結果は個人用と一致しないため、終了値だけを取り直す。
    if (capture === 'comparison' && error?.code === 'ENOBUFS') return run(args, accept, false);
    if (error || !accept(status)) hold('ローカル Git の比較に必要な情報を確認できません。');
    return { status, stdout };
  };
  return Object.assign((...args) => run(args).stdout, { run });
}

function atCommit(git, commit) {
  const entry = /^(100755|100644) blob ([0-9a-f]+)\t([^\0]+)\0$/.exec(
    git('ls-tree', '-z', commit, '--', template).toString(),
  );
  if (!entry || entry[3] !== template) hold('指定された版に通常の Bot テンプレートがありません。');
  const [, mode, oid] = entry;
  return { mode, oid, content: text(git('cat-file', 'blob', oid)) };
}

function range(start, count = '1') {
  if (count === '0') return `${start}行の後（0行）`;
  if (count === '1') return `${start}行`;
  return `${start}–${Number(start) + Number(count) - 1}行`;
}

function changedRanges(git, base, next) {
  const { stdout } = git.run([
    'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--no-relative',
    '--text', '--diff-algorithm=myers', '--no-indent-heuristic', '--unified=0',
    '--inter-hunk-context=0', '--output-indicator-new=+', '--output-indicator-old=-',
    '--output-indicator-context= ', '--', base, next,
  ], (status) => status === 1);
  const matches = stdout.toString().matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/gm);
  const ranges = Array.from(matches, ([, oldStart, oldCount, newStart, newCount]) =>
    `旧 ${range(oldStart, oldCount)} → 新 ${range(newStart, newCount)}`);
  if (!ranges.length) hold('テンプレートの変更行を確認できません。');
  return ranges;
}

function withTemplateCopies(base, next, compare) {
  const dir = mkdtempSync(join(tmpdir(), 'check-bot-rules-'));
  try {
    const oldPath = join(dir, 'base');
    const newPath = join(dir, 'new');
    writeFileSync(oldPath, base, { mode: 0o600, flag: 'wx' });
    writeFileSync(newPath, next, { mode: 0o600, flag: 'wx' });
    return compare(oldPath, newPath, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function check(args) {
  const [projectPath, soulPath] = argumentsFor(args);
  const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
  const git = localGit(root);
  if (realpathSync(git('rev-parse', '--show-toplevel').toString().replace(/\r?\n$/, '')) !== root) {
    hold('配布フォルダの Git ルートを確認できません。');
  }
  const head = git('rev-parse', '--verify', 'HEAD^{commit}').toString().trim();
  const applied = appliedVersion(readText(projectPath), head.length);
  const personal = readText(soulPath);
  if (git('rev-parse', '--verify', `${applied}^{commit}`).toString().trim() !== applied) {
    hold('適用した規則版がローカルのコミットと一致しません。');
  }
  const base = atCommit(git, applied);
  const next = atCommit(git, head);
  const current = join(root, template);
  const index = git('ls-files', '--stage', '-z', '--', template).toString();
  const filemode = process.platform !== 'win32' && git.run(['config', '--type=bool', '--get', 'core.filemode'],
    (status) => status === 0 || status === 1).stdout.toString().trim() !== 'false';
  if (index !== `${next.mode} ${next.oid} 0\t${template}\0`
      || realpathSync(current) !== current || readText(current) !== next.content
      || (filemode && Boolean(lstatSync(current).mode & 0o100) !== (next.mode === '100755'))) {
    hold('作業ツリーまたはステージの Bot テンプレートが HEAD と一致しません。');
  }
  if (base.content === next.content) {
    console.log('操作不要: 配布テンプレートの内容は変わっていません。');
    return 0;
  }
  const { status, ranges } = withTemplateCopies(base.content, next.content, (oldPath, newPath, dir) => {
    const ranges = changedRanges(git, oldPath, newPath);
    if (personal === next.content) return { status: 0, ranges };
    const personalPath = join(dir, 'personal');
    writeFileSync(personalPath, personal, { mode: 0o600, flag: 'wx' });
    // Git の競合件数は 127 で打ち切られる。統合結果はメモリ上の比較だけに使う。
    const { status, stdout } = git.run(['merge-file', '-p', '--', personalPath, oldPath, newPath],
      (status) => Number.isInteger(status) && status >= 0 && status <= 127, 'comparison');
    if (status !== 0) return { status: 2, ranges };
    return { status: stdout?.equals(Buffer.from(personal)) ? 0 : 1, ranges };
  });
  console.log([
    '操作不要: 個人用の規則には新版テンプレートの変更がすでに反映されています。',
    '要承認: テンプレートに更新があり、三者比較では競合しません。',
    '保留: テンプレートの更新と個人編集が競合しています。',
  ][status]);
  console.log(`テンプレートの変更行:\n${ranges.join('\n')}`);
  return status;
}

try {
  process.exitCode = check(process.argv.slice(2));
} catch (error) {
  // 入力本文・パス・Git の診断は表示しない。
  console.log(`保留: ${error instanceof Hold ? error.message : '比較に必要なファイルまたは情報を確認できません。'}`);
  process.exitCode = 2;
}
