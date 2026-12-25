import { closeSync, constants, fstatSync, lstatSync, openSync, readSync,
  readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, normalize, parse, relative, resolve, sep } from 'node:path';
import { TextDecoder, types } from 'node:util';

const windows = process.platform === 'win32';
const key = (path) => windows ? path.toLowerCase() : path;
const same = (a, b) => key(a) === key(b);
const sha = (value) => typeof value === 'string' && [40, 64].includes(value.length) &&
  !/[^0-9a-f]/u.test(value) && /[1-9a-f]/u.test(value);
const windowsPart = (part) => !/[<>:"|?*]|[ .]$/u.test(part) &&
  !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/iu.test(part);

function demand(ok) {
  if (!ok) throw new Error();
}

function data(object, field) {
  demand(object && typeof object === 'object' && !types.isProxy(object));
  const property = Object.getOwnPropertyDescriptor(object, field);
  demand(!property || Object.hasOwn(property, 'value'));
  return property?.value;
}

function local(path) {
  demand(typeof path === 'string' && path.isWellFormed() && !/[\x00-\x1f\x7f]/u.test(path));
  const native = windows ? path.replaceAll('/', '\\') : path;
  demand(isAbsolute(native) && !native.startsWith('//') && !native.startsWith('\\\\') &&
    (windows ? /^[a-z]:\\/iu.test(native) : !native.includes('\\')));
  const tail = native.slice(parse(native).root.length);
  demand(tail && !native.endsWith(sep) && native === normalize(native));
  demand(!windows || tail.split(sep).every(windowsPart));
  return native;
}

function branchName(name) {
  return typeof name === 'string' && name.isWellFormed() && name.length > 0 && name.length <= 240 &&
    name !== '@' && key(name) !== key('HEAD') &&
    !name.startsWith('-') && !name.endsWith('.') && !name.includes('..') && !name.includes('@{') &&
    !/[\x00-\x20\x7f~^:?*\[\\]/u.test(name) &&
    name.split('/').every((part) => part && !part.startsWith('.') && !key(part).endsWith('.lock') &&
      (!windows || windowsPart(part)));
}

function workspace(value, roles) {
  const root = local(data(value, 'root'));
  const entries = data(value, 'members');
  demand(!types.isProxy(entries) && Array.isArray(entries) && entries.length === roles.length);
  const members = roles.map((_, i) => {
    const item = data(entries, i);
    const role = data(item, 'role');
    const path = local(data(item, 'path'));
    const branch = data(item, 'branch');
    const baseSha = data(item, 'baseSha');
    const suppliedCommonDir = data(item, 'commonDir');
    const commonDir = suppliedCommonDir === undefined ? undefined : local(suppliedCommonDir);
    const worktreeId = data(item, 'worktreeId');
    demand(commonDir === undefined ? worktreeId === undefined :
      typeof worktreeId === 'string' && worktreeId.length > 0 && worktreeId.isWellFormed() &&
      worktreeId === worktreeId.trim() && worktreeId !== '.' && worktreeId !== '..' &&
      !/[\/\\\x00-\x1f\x7f]/u.test(worktreeId) && windowsPart(worktreeId));
    demand(roles.includes(role) && same(dirname(path), root) && key(basename(path)) !== '.git' &&
      branchName(branch) && sha(baseSha));
    return { role, path, branch, baseSha, commonDir, worktreeId };
  });
  demand(new Set(members.map(({ role }) => role)).size === roles.length &&
    new Set(members.map(({ path }) => key(path))).size === roles.length);
  return { root, members };
}

function nested(parent, child) {
  const diff = relative(parent, child);
  return diff === '' || (!isAbsolute(diff) && diff !== '..' && !diff.startsWith(`..${sep}`));
}

function entry(path) {
  try { return lstatSync(path, { bigint: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function directory(path) {
  const stat = entry(path);
  demand(stat?.isDirectory());
  return stat;
}

function canonicalDirectory(path) {
  const parents = [];
  for (let part = path; ; part = dirname(part)) {
    parents.push(part);
    if (dirname(part) === part) break;
  }
  for (const parent of parents.reverse()) directory(parent);
  const actual = realpathSync.native(path);
  demand(same(actual, path));
  return actual;
}

function layout({ root, members }) {
  canonicalDirectory(root);
  const names = new Set(members.map(({ path }) => key(basename(path))));
  for (const child of readdirSync(root, { withFileTypes: true })) {
    const name = key(child.name);
    demand(name !== '.git');
    if (names.delete(name)) demand(child.isDirectory());
    else demand(child.isFile()); // 不明な子やリンクは中に入らず拒否する。
  }
  demand(names.size === 0);
}

function identity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

function text(path, expected = entry(path), limit = 4096) {
  demand(expected?.isFile() && expected.nlink === 1n && expected.size <= BigInt(limit));
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const actual = fstatSync(fd, { bigint: true });
    demand(actual.isFile() && actual.nlink === 1n && identity(actual, expected));
    const buffer = Buffer.allocUnsafe(limit + 1);
    let size = 0;
    while (size < buffer.length) {
      const read = readSync(fd, buffer, size, buffer.length - size, size);
      if (!read) break;
      size += read;
    }
    demand(size <= limit);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
  } finally { closeSync(fd); }
}

function line(value) {
  if (value.endsWith('\n')) value = value.slice(0, value.endsWith('\r\n') ? -2 : -1);
  demand(!/[\r\n\0]/u.test(value));
  return value;
}

function loose(git, ref) {
  const parts = ref.split('/');
  let parent = git;
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part);
    const stat = entry(parent);
    if (!stat) return undefined;
    demand(stat.isDirectory());
  }
  const path = join(parent, parts.at(-1));
  const stat = entry(path);
  return stat && line(text(path, stat));
}

function packed(git, ref) {
  const path = join(git, 'packed-refs');
  let result;
  const contents = text(path, entry(path), 1024 * 1024);
  for (const [index, record] of contents.replace(/\r?\n$/u, '').split(/\r?\n/u).entries()) {
    if (index === 0 && /^# pack-refs with: [a-z -]*$/u.test(record)) continue;
    if (record.startsWith('^') && sha(record.slice(1))) continue;
    const space = record.indexOf(' ');
    const value = record.slice(0, space);
    const name = record.slice(space + 1);
    demand(space > 0 && sha(value) && /^refs\/[^\x00-\x20\x7f]+$/u.test(name));
    if (name === ref) {
      demand(result === undefined);
      result = value;
    }
  }
  return result;
}

function target(from, value) {
  demand(value && value === value.trim());
  const native = windows ? value.replaceAll('/', '\\') : value;
  if (isAbsolute(native)) return local(native);
  demand(native && (!windows || !native.includes(':')));
  const path = local(resolve(from, native));
  demand(same(relative(from, path), native));
  return path;
}

function gitDirectories(marker, commonDir, worktreeId) {
  const stat = entry(marker);
  if (stat?.isDirectory()) {
    demand(commonDir === undefined && !entry(join(marker, 'commondir')) && !entry(join(marker, 'gitdir')));
    return { git: marker, common: marker };
  }
  demand(commonDir !== undefined && stat?.isFile());
  const pointer = line(text(marker, stat));
  demand(pointer.startsWith('gitdir: '));
  const git = join(commonDir, 'worktrees', worktreeId);
  demand(target(dirname(marker), pointer.slice(8)) === git);
  canonicalDirectory(git);
  demand(same(target(git, line(text(join(git, 'commondir')))), commonDir));
  demand(same(target(git, line(text(join(git, 'gitdir')))), marker));
  return { git, common: commonDir };
}

function member({ path, branch, baseSha, commonDir, worktreeId }) {
  const actual = canonicalDirectory(path);
  const stat = directory(actual);
  const { git, common } = gitDirectories(join(actual, '.git'), commonDir, worktreeId);
  demand(!entry(join(common, 'reftable')));
  directory(join(common, 'objects'));
  directory(join(common, 'refs'));
  const ref = `refs/heads/${branch}`;
  demand(line(text(join(git, 'HEAD'))) === `ref: ${ref}`);
  demand((loose(common, ref) ?? packed(common, ref)) === baseSha);
  return { actual, stat, branch };
}

// X/Y: { root, members: [{ role, path, branch, baseSha, commonDir?, worktreeId? }] }。
// linked worktree では本人が共通 Git 管理領域と自分の管理ディレクトリ名を対で事前指定する。
// 既存の架空データ専用。検査中にツリーを書き換えないこと。
// Git の設定・オブジェクトは読まないため、実効設定やオブジェクトの実在、
// Orca の動作はこのメタデータ照合では確認できない。
export function verifyPlacement(options) {
  const rows = [
    { label: '架空データの入力確認', status: '失敗' },
    { label: 'X の直下構成と Git ルートの配置・ブランチ・HEAD', status: '未実施' },
    { label: 'Y の直下構成と Git ルートの配置・ブランチ・HEAD', status: '未実施' },
    { label: 'X/Y の Client の実パスとブランチの分離', status: '未実施' },
    { label: 'Git 実効ルート・オブジェクト（設定は未照会）', status: '本人確認' },
    { label: 'Orca 画面', status: '本人確認' },
    { label: 'Worker の現在地・Dispatch', status: '本人確認' },
    { label: 'C のツール履歴（全件一覧・対象外アクセスなし）・次の一手（X と一致）', status: '未実施' },
    { label: '内部 RPC・実モデル・利用量', status: '未実施' },
  ];
  let x, y, groups;
  try {
    const scenario = data(options, 'scenario');
    demand((scenario === 'B' || scenario === 'C') && data(options, 'confirmedFictional') === true);
    x = workspace(data(options, 'X'), ['Client', 'Server']);
    if (scenario === 'B') {
      y = workspace(data(options, 'Y'), ['Client']);
      demand(!nested(x.root, y.root) && !nested(y.root, x.root));
    }
    groups = y ? [x, y] : [x];
    for (const group of groups) for (const { commonDir } of group.members) {
      demand(commonDir === undefined || groups.every(({ root }) => !nested(root, commonDir) && !nested(commonDir, root)));
    }
    rows[0].status = '合格';
    if (scenario === 'C') rows[7].status = '本人確認';
  } catch { return rows; }

  let blocked = false;
  groups.forEach((group, i) => {
    try { layout(group); }
    catch { rows[i + 1].status = '失敗'; blocked = true; }
  });
  if (blocked) return rows;

  const clients = groups.map((group, i) => {
    try {
      const results = group.members.map(member);
      rows[i + 1].status = '合格';
      return results[group.members.findIndex(({ role }) => role === 'Client')];
    } catch { rows[i + 1].status = '失敗'; }
  });
  if (y && clients.every(Boolean)) {
    const [a, b] = clients;
    rows[3].status = !same(a.actual, b.actual) && !identity(a.stat, b.stat) &&
      !same(a.branch, b.branch) ? '合格' : '失敗';
  }
  return rows;
}
