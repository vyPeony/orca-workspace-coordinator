import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

class Hold extends Error {}
const hold = (message) => { throw new Hold(message); };
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const byNull = (bytes) => decoder.decode(bytes).split('\0').slice(0, -1);

function command(exe, args, options, label, input) {
  const result = spawnSync(exe, args, {
    ...options, input, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, timeout: 120_000,
  });
  // 子の出力や例外にはステージの値や環境の情報が含まれ得る。
  if (result.error || result.status !== 0) hold(`${label} に失敗しました。`);
  return result.stdout;
}

function gitCommand(cwd, env) {
  return (args, label = 'ローカル Git', input) => command('git', [
    '--no-pager', '--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false',
    '-c', 'core.attributesFile=/dev/null', '-c', 'protocol.allow=never', ...args,
  ], { cwd, env }, label, input);
}

function treeEntries(git, oid) {
  const entries = new Map();
  for (const record of byNull(git(['ls-tree', '-r', '-t', '-z', oid]))) {
    const match = /^(040000 tree|100(?:644|755) blob) ([a-f\d]+)\t(.+)$/u.exec(record);
    if (!match) hold('ツリーに通常ファイル・ディレクトリ以外の項目があります。');
    const [, kind, object, path] = match;
    if (/[\\\x00-\x1f\x7f]/u.test(path) || path.split('/').some((part) =>
      !part || part === '.' || part === '..' || part.toLowerCase() === '.git') || entries.has(path)) {
      hold('ZIP と安全に照合できないツリーパスがあります。');
    }
    entries.set(path, { directory: kind === '040000 tree', object });
  }
  if (!entries.size) hold('ステージのツリーが空です。');
  return entries;
}

function diskEntries(root, parent = '', entries = new Map()) {
  for (const item of readdirSync(join(root, parent), { withFileTypes: true })) {
    const path = parent ? `${parent}/${item.name}` : item.name;
    if (!item.isFile() && !item.isDirectory()) hold('展開・生成結果に通常ファイル以外の項目があります。');
    entries.set(path, item.isDirectory());
    if (item.isDirectory()) diskEntries(root, path, entries);
  }
  return entries;
}

function compare(expected, actual, bytesMatch, label) {
  if (expected.size !== actual.size) hold(`${label}: パス件数が一致しません。`);
  let entry = 0;
  for (const [path, item] of expected) {
    entry++;
    if (actual.get(path) !== item.directory) hold(`${label}: 項目 ${entry} のパスまたは種類が一致しません。`);
    if (!item.directory && !bytesMatch(path, item)) hold(`${label}: 項目 ${entry} のバイトが一致しません。`);
  }
}

function checkArchive(git, oid, entries, scratch, cwd, env) {
  const files = [...entries].filter(([, item]) => !item.directory).map(([path]) => path);
  const attrs = byNull(git(['check-attr', `--source=${oid}`, '--stdin', '-z', 'export-ignore', 'export-subst'],
    '固定ツリーの公開属性確認', `${files.join('\0')}\0`));
  for (let i = 0; i < files.length; i++) {
    for (const [j, attribute] of ['export-ignore', 'export-subst'].entries()) {
      const offset = (i * 2 + j) * 3;
      if (attrs[offset] !== files[i] || attrs[offset + 1] !== attribute ||
          !['unset', 'unspecified'].includes(attrs[offset + 2])) {
        hold('ZIP の除外・置換属性が有効、または属性の確認ができません。');
      }
    }
  }
  const zip = join(scratch, 'release.zip');
  git(['archive', '--format=zip', `--output=${zip}`, oid], '固定ツリーからの ZIP 作成');
  command('unzip', ['-qq', zip, '-d', cwd], { cwd: scratch, env }, 'ZIP の展開');
  compare(entries, diskEntries(cwd), (path, { object }) =>
    readFileSync(join(cwd, path)).equals(git(['cat-file', 'blob', object], 'Git blob の読み取り')),
  'Git blob と ZIP');
}

const privateNames = [
  /^(?:Projects|Common|Tasks|Outputs|local|private|SOUL\.md)(?:\/|$)/i,
  /(?:^|\/)(?:\.env[^/]*|\.npmrc|\.netrc|\.git-credentials|\.aws|\.ssh|\.citations|\.orca|\.vscode|\.idea|node_modules|MEMORY\.md|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:credentials|secrets)\.(?:json|toml|ya?ml)|[^/]+\.(?:pem|key|pfx|p12|kdbx|db(?:-[^/]*)?|sqlite[^/]*|log|bak|local\.[^/]+))(?:\/|$)/i,
];
const privateValues = [
  /-----BEGIN (?:[A-Z\d]+ )*PRIVATE KEY-----/,
  /\b(?:github_pat_[\w]{20,}|gh[pousr]_[\w]{20,}|(?:AKIA|ASIA)[A-Z\d]{16}|xox[baprs]-[\w-]{10,}|sk-(?:proj-)?[\w-]{20,})\b/,
  /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd|secret[_-]?key|(?:github|openai|orca)[_-]?token)["']?\s*[:=]\s*["']?[\w+/.@-]{8,}/i,
  /\b(?:authorization["']?\s*[:=]\s*["']?\s*bearer\s+[\w.+/=-]{8,}|https?:\/\/[^\s/:@]+:[^\s/@]+@)/i,
  /(?:\/(?:home|Users)\/[\w.-]+\/|[a-z]:[\\/]Users[\\/][\w.-]+[\\/])/i,
];

function markdownBody(text) {
  let fence;
  return text.split('\n').map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = undefined;
      return '';
    }
    if (mark) { fence = mark[1]; return ''; }
    return line;
  }).join('\n').replace(/(`+)[^\r\n]*?\1/g, '');
}

function* linkTargets(path, text) {
  if (/\.(?:md|markdown)$/i.test(path)) {
    text = markdownBody(text).replace(/<!--[^]*?-->/g, '');
    const destination = String.raw`(?:<([^>\r\n]+)>|((?:\\[^\r\n]|\([^()\r\n]*\)|[^\s()])+))`;
    const inline = new RegExp(String.raw`(?<!\\)\]\([\t ]*${destination}(?=\s|\))`, 'g');
    const reference = new RegExp(String.raw`^ {0,3}\[[^\]\r\n]+\]:[\t ]*(?:\r?\n[\t ]*)?${destination}`, 'gm');
    for (const pattern of [inline, reference]) {
      for (const [, enclosed, bare] of text.matchAll(pattern)) {
        yield (enclosed ?? bare).replace(/\\([!-/:-@[-`{-~])/g, '$1');
      }
    }
  } else {
    text = text.replace(/<!--[^]*?-->/g, '').replace(/(<(?:script|style)\b[^>]*>)[^]*?<\/(?:script|style)\s*>/gi, '$1');
  }

  for (const [, tag] of text.matchAll(/<[a-z][\w:-]*\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    for (const [, attr, double, single, bare] of tag.matchAll(/\s+([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s'"=<>`]+)))?/g)) {
      const value = double ?? single ?? bare;
      if (value === undefined) continue;
      if (/^(?:href|src|poster|cite|data|action|formaction|xlink:href)$/i.test(attr)) yield value;
    }
  }
}

function localTargetExists(from, raw, entries) {
  try {
    const href = raw.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|quot|apos|lt|gt));/gi,
      (_, dec, hex, named) => named ? { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }[named.toLowerCase()]
        : String.fromCodePoint(dec ? Number(dec) : Number.parseInt(hex, 16))).trim();
    if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|[?#])/i.test(href)) return !/^[a-z]:[\\/]/i.test(href);
    const target = decodeURIComponent(href.split(/[?#]/, 1)[0]);
    if (/^\/|[\\\x00-\x1f\x7f]/u.test(target)) return false;
    const parent = posix.dirname(from);
    const stack = parent === '.' ? [] : parent.split('/');
    for (const part of target.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!stack.length) return false;
        stack.pop();
      } else stack.push(part);
    }
    const item = entries.get(stack.join('/'));
    return !stack.length || Boolean(item && (!/\/(?:\.{1,2})?$/.test(target) || item.directory));
  } catch {
    return false;
  }
}

function scan(entries, cwd) {
  const secrets = [];
  const broken = [];
  let entry = 0;
  for (const [path, { directory }] of entries) {
    entry++;
    const body = directory ? '' : readFileSync(join(cwd, path)).toString('utf8');
    if (privateNames.some((pattern) => pattern.test(path)) ||
        privateValues.some((pattern) => pattern.test(path) || pattern.test(body))) secrets.push(entry);
    if (!directory && /\.(?:md|markdown|html?)$/i.test(path)) {
      for (const target of linkTargets(path, body)) {
        if (!localTargetExists(path, target, entries)) broken.push(entry);
      }
    }
  }
  const report = (kind, items) => `${kind}: ${items.length} 件 (項目 ${[...new Set(items)].slice(0, 20).join(', ')})`;
  const findings = [secrets.length && report('機密候補', secrets), broken.length && report('相対リンク候補', broken)].filter(Boolean);
  if (findings.length) hold(findings.join(' / '));
}

function buildAndTest(entries, cwd, scratch, env) {
  const sources = [...entries].filter(([path, item]) =>
    !item.directory && /^src\/.+\.(?:mts|cts|ts)$/u.test(path)).map(([path]) => path);
  if (!sources.length || !entries.get('dist')?.directory) hold('src の TypeScript または配布用 dist がありません。');
  const build = join(scratch, 'build');
  const types = join(scratch, 'types');
  mkdirSync(types);
  command('tsc', ['--strict', '--target', 'es2022', '--module', 'nodenext', '--rootDir', 'src',
    '--typeRoots', types, '--outDir', build, '--noEmitOnError', ...sources], { cwd, env }, 'クリーンな tsc 再ビルド');
  const dist = new Map([...entries].filter(([path]) => path.startsWith('dist/'))
    .map(([path, item]) => [path.slice(5), item]));
  compare(dist, diskEntries(build), (path) =>
    readFileSync(join(cwd, 'dist', path)).equals(readFileSync(join(build, path))), '再ビルドと dist');
  // 既存テストが架空の system Git 設定パスを指定できるようにしつつ、ホストの設定は読まない。
  const testEnv = { ...env, GIT_CONFIG_SYSTEM: '/dev/null', GIT_CEILING_DIRECTORIES: scratch };
  delete testEnv.GIT_CONFIG_NOSYSTEM;
  const result = command(process.execPath, ['--test', '--test-reporter=tap'], { cwd, env: testEnv }, '隔離 Node テスト');
  const summary = /(?:^|\n)# tests (\d+)\n# suites \d+\n# pass (\d+)\n# fail 0\n# cancelled 0\n# skipped (\d+)\n# todo (\d+)\n# duration_ms [\d.]+\s*$/u;
  const counts = summary.exec(result.toString());
  if (!counts || counts[2] === '0') hold('隔離 Node テストの実行件数を確認できません。');
  const [, count, passed, skipped, todo] = counts;
  console.log(`Node テスト: ${count} 件 (成功 ${passed}、スキップ ${skipped}、TODO ${todo})`);
}

function check() {
  if (process.platform !== 'linux' || process.argv.length !== 2) hold('使い方 (Ubuntu): node tools/check-release.mjs');
  for (const variable of ['GIT_INDEX_FILE', 'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) {
    if (Object.hasOwn(process.env, variable)) {
      hold(`${variable} が指定されています。通常のステージを検査するには指定を解除してください。`);
    }
  }
  const scratch = mkdtempSync(join(tmpdir(), 'check-release-'));
  try {
    const cwd = join(scratch, 'zip');
    const home = join(scratch, 'home');
    const temp = join(scratch, 'tmp');
    for (const path of [cwd, home, temp]) mkdirSync(path);
    const path = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter);
    if (!path) hold('信頼済みの Git・unzip・tsc を絶対パスの PATH に用意してください。');
    const env = {
      PATH: path, HOME: home, XDG_CONFIG_HOME: home, TMPDIR: temp, LC_ALL: 'C.UTF-8',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1',
      GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
    };
    const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
    const git = gitCommand(root, env);
    if (git(['rev-parse', '--show-toplevel']).toString().replace(/\n$/, '') !== root) {
      hold('ツールを置いた配布フォルダの Git ルートを確認できません。');
    }
    const oid = git(['write-tree'], 'ステージの固定').toString().trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(oid)) hold('固定ツリーの OID を確認できません。');
    console.log(`tree: ${oid}`);
    const entries = treeEntries(git, oid);
    checkArchive(git, oid, entries, scratch, cwd, env);
    scan(entries, cwd);
    buildAndTest(entries, cwd, scratch, env);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  console.log('合格: 公開前ローカル検査');
}

try {
  check();
} catch (error) {
  console.error(`保留: ${error instanceof Hold ? error.message : '検査に必要なファイルまたは情報を確認できません。'}`);
  process.exitCode = 1;
}
