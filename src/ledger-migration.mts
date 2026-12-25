const project = 'PROJECT.md';
const repositories = 'REPOSITORIES.md';
type File = typeof project | typeof repositories;
type Ledgers = Readonly<Record<File, string>>;
type Field = { file: File; name: string };
type Result = { status: 'conflict'; file: File } | { status: 'unchanged' }
  | { status: 'changes'; fields: Field[]; candidate: Ledgers };
type Line = { text: string; eol: string };
// Keep the raw cells and the exact span before/after the final pipe.
type Row = { cells: string[]; end: number };
type Table = { bom: string; lines: Line[]; start: number; end: number; rows: Row[] };

function pipes(text: string): number[] {
  const result: number[] = [];
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '|' && !escaped) result.push(i);
    escaped = text[i] === '\\' && !escaped;
  }
  return result;
}

function parseRow(text: string): Row | undefined {
  const positions = pipes(text);
  const end = positions[positions.length - 1];
  if (positions.length < 2 || !/^ {0,3}$/.test(text.slice(0, positions[0]))
    || !/^[ \t]*$/.test(text.slice(end + 1))) return;
  return { cells: positions.slice(1).map((position, i) => text.slice(positions[i] + 1, position)), end };
}

const separator = (row: Row) => row.cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
const boundary = (text: string) => /^[ \t]*$|^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|[-+*][ \t]|\d+[.)][ \t]|`{3,}|~{3,}|<!--)/.test(text);

function hasStandardHeader(text: string, file: File): boolean {
  if (/^(?: {4}| *\t)/.test(text) || boundary(text)) return false;
  const positions = pipes(text);
  if (!positions.length) return false;
  const edges = [-1, ...positions, text.length];
  const cells = edges.slice(1).map((edge, i) => text.slice(edges[i] + 1, edge).trim());
  if (!cells[0]) cells.shift();
  if (!cells[cells.length - 1]) cells.pop();
  return file === project ? cells[0] === '項目' && ['記入欄', '記入例'].includes(cells[1])
    : cells.includes('repo ID');
}

function parseTable(markdown: string, file: File): Table | undefined {
  if (/\0|\r(?!\n)/.test(markdown)) return;
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const pieces = markdown.slice(bom.length).split(/(\r?\n)/);
  const lines = pieces.filter((_, i) => i % 2 === 0)
    .map((text, i) => ({ text, eol: pieces[2 * i + 1] ?? '' }));
  let table: Table | undefined;
  let fence = '';
  let comment = false;
  for (let i = 0; i < lines.length; i++) {
    const { text } = lines[i];
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text)?.[1];
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = '';
      continue;
    }
    if (comment || /^ {0,3}<!--/.test(text)) {
      comment = !text.includes('-->');
      continue;
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1] ?? '';
    if (fence) continue;
    // A pipe-containing row in another table is not a header.
    if ((i && pipes(lines[i - 1].text).length && !boundary(lines[i - 1].text))
        || !hasStandardHeader(text, file)) continue;
    const header = parseRow(text);
    if (!header || table) return;
    const rows = [header];
    let end = i + 1;
    while (end < lines.length && !boundary(lines[end].text)) {
      const row = parseRow(lines[end].text);
      if (!row || row.cells.length !== header.cells.length || separator(row) !== (end === i + 1)) return;
      rows.push(row);
      end++;
    }
    if (rows.length < 2) return;
    table = { bom, lines, start: i, end, rows };
    i = end - 1;
  }
  return table;
}

function label(cell: string) {
  const name = cell.trim();
  const key = name.replace(/\s*(?:（\s*任意\s*）|\(\s*(?:任意|optional)\s*\)|【\s*任意\s*】|\[\s*(?:任意|optional)\s*\])\s*$/iu, '').trim();
  return { name, key, optional: name !== key };
}

function labels(cells: readonly string[]) {
  const result = new Map<string, ReturnType<typeof label>>();
  for (const cell of cells) {
    const item = label(cell);
    if (!item.key || result.has(item.key) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(item.name)) return;
    result.set(item.key, item);
  }
  return result;
}

function missing(oldCells: string[], newCells: string[], currentCells: string[]) {
  const old = labels(oldCells), next = labels(newCells), current = labels(currentCells);
  if (!old || !next || !current) return;
  for (const [key, item] of old) {
    if (!item.optional && (next.get(key)?.optional !== false || !current.has(key))) return;
  }
  return [...next.values()].filter(({ optional, key }) =>
    !optional && old.get(key)?.optional !== false && !current.has(key));
}

function render(table: Table): string {
  return table.bom + table.lines.map(({ text, eol }) => text + eol).join('');
}

// Do not copy template data (including example values) into a personal ledger.
function neutral(cell: string): string {
  return cell.trim() === '' ? '' : '未確認';
}

const appendCell = (cell: string) => cell ? ` ${cell} |` : ' |';

function migrateProject(old: Table, next: Table, current: Table) {
  if (old.rows[0].cells.length !== 2 || next.rows[0].cells.length !== 2
      || !labels(current.rows[0].cells)) return;
  const keys = ({ rows }: Table) => rows.slice(2).map(({ cells }) => cells[0]);
  const additions = missing(keys(old), keys(next), keys(current));
  if (!additions) return;
  if (additions.length) {
    const previous = current.lines[current.end - 1];
    const eol = previous.eol || current.lines[current.start].eol;
    const tail = previous.eol;
    previous.eol = eol;
    const defaults = new Map(next.rows.slice(2).map(({ cells }) => [label(cells[0]).key, neutral(cells[1])]));
    current.lines.splice(current.end, 0, ...additions.map(({ name, key }, i) => ({
      text: `|${appendCell(name)}${appendCell(defaults.get(key) ?? '')}${' |'.repeat(current.rows[0].cells.length - 2)}`,
      eol: i === additions.length - 1 ? tail : eol,
    })));
  }
  return additions;
}

function migrateRepositories(old: Table, next: Table, current: Table) {
  const additions = missing(old.rows[0].cells, next.rows[0].cells, current.rows[0].cells);
  if (!additions) return;
  if (additions.length) {
    const columns = additions.map(({ key, name }) => {
      const index = next.rows[0].cells.findIndex((cell) => label(cell).key === key);
      const defaults = next.rows.slice(2);
      const value = defaults.length && defaults.every(({ cells }) => neutral(cells[index]) === '') ? '' : '未確認';
      return [name, next.rows[1].cells[index].trim(), value];
    });
    current.rows.forEach(({ end }, i) => {
      const line = current.lines[current.start + i];
      const suffix = columns.map((column) => appendCell(column[Math.min(i, 2)])).join('');
      line.text = line.text.slice(0, end + 1) + suffix + line.text.slice(end + 1);
    });
  }
  return additions;
}

export function migrateLedgers(old: Ledgers, next: Ledgers, current: Ledgers): Result {
  const fields: Field[] = [];
  const candidate = { [project]: current[project], [repositories]: current[repositories] };
  for (const file of [project, repositories] as const) {
    const a = parseTable(old[file], file), b = parseTable(next[file], file), c = parseTable(current[file], file);
    if (!a || !b || !c) return { status: 'conflict', file };
    const additions = file === project ? migrateProject(a, b, c) : migrateRepositories(a, b, c);
    if (!additions) return { status: 'conflict', file };
    if (additions.length) {
      fields.push(...additions.map(({ name }) => ({ file, name })));
      candidate[file] = render(c);
    }
  }
  return fields.length ? { status: 'changes', fields, candidate } : { status: 'unchanged' };
}
