import { fillRepositories, isSafeCell, isSafeComponent } from './init.mjs';

const projectHeader = ['項目', '記入欄'];
const repositoryHeader = ['repo ID', 'member ID', 'member 名', 'repo の絶対パス', 'Workspace ID',
  '実行環境', 'Worktree セレクター', '既定のベースブランチ', '役割'];
const fields = ['`projectId`', '個人領域ルート（絶対パス）', 'プロジェクト領域（絶対パス）', '対象'];
const unknown = '未確認';
const code = (value: string) => `\`${value}\``;
export const key = (value: string) => value.normalize('NFKC').toLowerCase();

function invalid(): never { throw new Error('PROJECT.md と REPOSITORIES.md の形式または対象が不整合です。'); }

function visibleLines(lines: string[]) {
  let fence: string | undefined;
  let comment = false;
  return lines.map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return false;
    }
    if (!comment && marker) { fence = marker[1]; return false; }
    const hidden = comment || line.includes('<!--');
    for (const token of line.matchAll(/<!--|-->/g)) {
      if (!comment && token[0] === '<!--') comment = true;
      else if (comment && token[0] === '-->') comment = false;
    }
    return !hidden;
  });
}

function table(text: string, header: string[]) {
  const lines = Array.from(text.matchAll(/[^\r\n]*(?:\r\n|\n|$)/g), (match) => ({
    raw: match[0], offset: match.index!, cells: match[0].replace(/\r?\n$/, '').split('|'),
  })).filter(({raw}) => raw);
  if (lines.map(({raw}) => raw).join('') !== text || text.startsWith('\ufeff')) invalid();
  function values({ cells }: typeof lines[number]) {
    if (cells[0] !== '' || !/^\s*$/.test(cells.at(-1)!)) invalid();
    return cells.slice(1, -1).map((cell) => cell.trim());
  }
  const visible = visibleLines(lines.map(({raw}) => raw));
  const headers = lines.flatMap((line, index) => {
    return visible[index] && line.cells.length === header.length + 2 && line.cells[0] === '' &&
      header.every((item, column) => line.cells[column + 1].trim() === item) ? [index] : [];
  });
  const [start] = headers;
  if (headers.length !== 1 || !lines[start + 1]) invalid();
  values(lines[start]);
  const separator = lines[start + 1];
  const separators = values(separator);
  if (separators.length !== header.length || !separators.every((cell) => /^:?-{3,}:?$/.test(cell))) invalid();
  const rows = [];
  for (let i = start + 2; i < lines.length && /^[ \t]*\|/.test(lines[i].raw); i++) {
    const line = lines[i];
    const cells = values(line);
    if (!visible[i] || cells.length !== header.length) invalid();
    rows.push({ ...line, values: cells });
  }
  return { separator, rows };
}

function uncode(cell: string) {
  const value = /^`([^`]+)`$/.exec(cell)?.[1];
  if (!value || !isSafeCell(value)) invalid();
  return value;
}

export function readLedgers(project: string, repositories: string, scope: {id: string; root: string; directory: string}) {
  const projectRows = table(project, projectHeader).rows;
  const [id, root, directory, target] = fields.map((label) => {
    const matching = projectRows.filter((row) => row.values[0] === label);
    if (matching.length !== 1) invalid();
    return matching[0];
  });
  if (uncode(id.values[1]) !== scope.id || uncode(root.values[1]) !== scope.root ||
      uncode(directory.values[1]) !== scope.directory) invalid();
  const { separator, rows } = table(repositories, repositoryHeader);
  const entries = rows.map((row) => {
    const [name, path] = row.values.slice(2, 4).map(uncode);
    if (!isSafeComponent(name) || !['local', '`local`'].includes(row.values[5])) invalid();
    const ids = [0, 1, 4, 6].map((column) => {
      const cell = row.values[column];
      if (['', unknown, '対象外', '`未確認`', '`対象外`'].includes(cell)) return '';
      const value = cell.startsWith('`') ? uncode(cell) : cell;
      if (!isSafeCell(value) || /[\s/\\]/u.test(value)) invalid();
      return value;
    });
    return { name, path, ids, row };
  });
  for (const column of [0, 1, 3]) {
    const values = entries.map(({ids}) => ids[column]).filter(Boolean).map(key);
    if (new Set(values).size !== values.length) invalid();
  }
  const names = new Set(entries.map(({name}) => key(name)));
  const selection = target.values[1];
  if (selection && !/^`[^`]+`(?:、`[^`]+`)*$/.test(selection)) invalid();
  const targets = Array.from(selection.matchAll(/`([^`]+)`/g), (match) => match[1]);
  if (names.size !== entries.length || new Set(targets.map(key)).size !== targets.length ||
      entries.length !== targets.length || targets.some((name) => !entries.some((entry) => entry.name === name))) invalid();
  return { entries, target, targets, separator };
}

type Ledgers = ReturnType<typeof readLedgers>;

type Repository = { name: string; path: string; base: string | undefined; repoId?: string; selector?: string };
type Operation = { kind: 'add'; repository: Repository } | { kind: 'move'; path: string; to: string } | { kind: 'remove'; path: string };

function editRow(row: Ledgers['target'], cell: number, value: string, preservePadding = false) {
  const cells = [...row.cells];
  const current = cells[cell + 1];
  cells[cell + 1] = preservePadding ? current.replace(/\S(?:.*\S)?/, () => value) : ` ${value ? value + ' ' : ''}`;
  return { offset: row.offset, before: row.raw, after: cells.join('|') + (/\r?\n$/.exec(row.raw)?.[0] ?? '') };
}

export function planEdits(ledgers: Ledgers, operation: Operation) {
  const { target, targets, entries } = ledgers;
  if (operation.kind === 'add') return planAdditions(ledgers, [operation.repository]);
  const entry = entries.find(({path}) => path === operation.path);
  if (!entry) throw new Error('台帳内に指定パスがありません。');
  if (operation.kind === 'move') {
    return [{ offset: target.offset, before: target.raw, after: target.raw }, editRow(entry.row, 3, code(operation.to), true)];
  }
  return [editRow(target, 1, targets.filter((name) => name !== entry.name).map(code).join('、')),
    { offset: entry.row.offset, before: entry.row.raw, after: '' }];
}

export function planAdditions({ target, targets, separator, entries }: Ledgers, repositories: Repository[]) {
  const preceding = entries.at(-1)?.row ?? separator;
  const eol = /\r?\n$/.exec(preceding.raw)?.[0];
  const newline = eol ?? /\r?\n$/.exec(separator.raw)?.[0] ?? '\n';
  const rows = fillRepositories('| 未確認 | 未確認 | | | 未確認 | 未確認 | 未確認 | 未確認 | |', repositories)
    .replaceAll('\n', newline);
  return [editRow(target, 1, [...targets, ...repositories.map(({name}) => name)].map(code).join('、'), targets.length > 0),
    { offset: preceding.offset + preceding.raw.length, before: '', after: eol ? rows + newline : newline + rows }];
}

export function applyEdit(text: string, edit: { offset: number; before: string; after: string }) {
  return text.slice(0, edit.offset) + edit.after + text.slice(edit.offset + edit.before.length);
}

const referenceKey = (value: string) => key(value).replaceAll('\\', '/');

export function checkTask(text: string, filename: string, blocked: string[], selections: string[][]) {
  // Substring matches intentionally favor a false hold over missing an ID or a path suffix.
  const haystack = referenceKey(`${filename}\n${text}`);
  if (blocked.filter(Boolean).some((value) => haystack.includes(referenceKey(value)))) {
    throw new Error('進行中のタスク票から対象への参照があります。');
  }
  const lines = text.split(/\r?\n/);
  const visible = visibleLines(lines);
  const fields = lines.flatMap((line, index) => {
    const match = visible[index] && /^- 対象 Workspace と選択メンバー(?:（`\.\.\/\.\.\/REPOSITORIES\.md` と照合）)?[:：][ \t]*(.*)$/.exec(line);
    return match ? [match] : [];
  });
  const list = fields[0]?.[1].trim() ?? '';
  if (fields.length !== 1 || !/^`[^`]+`(?:[ \t]*[、,][ \t]*`[^`]+`)*$/.test(list) ||
      Array.from(list.matchAll(/`([^`]+)`/g), (match) => referenceKey(match[1])).some((token) =>
        selections.filter((aliases) => aliases.filter(Boolean).some((alias) => referenceKey(alias) === token)).length !== 1)) {
    throw new Error('進行中のタスク票の参照対象を判定できません。');
  }
}
