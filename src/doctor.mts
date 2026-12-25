export type Tool = 'Node.js' | 'Orca' | 'Copilot';
export type Query = { kind: 'missing' } | { kind: 'exited'; code: number | null; stdout: string };

const install: Record<Tool, string> = {
  'Node.js': 'インストールし、PATH を確認してください。',
  Orca: 'CLI をインストールし、PATH を確認してください。',
  Copilot: 'CLI をインストールし、PATH を確認してください。',
};

const numeric = '([0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8})';
const skillVersion = new RegExp(`^${numeric}$`);
const versions: Record<Tool, RegExp> = {
  'Node.js': new RegExp(`^v${numeric}$`),
  Orca: new RegExp(`^v?${numeric}$`),
  Copilot: new RegExp(`^v?${numeric}$`),
};
const brandedCopilotVersion = new RegExp(`^GitHub Copilot CLI v?${numeric}\\.?$`);

const issue = {
  missing: '未検出',
  failed: '照会失敗',
  invalid: '応答形式が不正',
  unsupported: '照会に未対応',
} as const;

const next = {
  failed: 'CLI が正常に起動できるか確認してください。',
  invalid: '対応する配布版か確認してください。',
} as const;

export function readVersion(tool: Tool, query: Query): string | undefined {
  if (query.kind !== 'exited' || query.code !== 0) return undefined;
  if (tool === 'Copilot') {
    const [firstLine] = query.stdout.split(/\r?\n/, 1);
    const version = brandedCopilotVersion.exec(firstLine.trim())?.[1];
    if (version !== undefined) return version;
  }
  return versions[tool].exec(query.stdout.trim())?.[1];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
}

function skillEntry(value: unknown): value is Record<string, unknown> & { name: string; id: string } {
  return record(value) && typeof value.name === 'string' && value.name.trim() !== ''
    && typeof value.id === 'string' && value.id.trim() !== '';
}

function skillState(query: Query | undefined) {
  if (query?.kind !== 'exited') return 'unknown';
  const envelope = readJson(query.stdout);
  if (record(envelope) && envelope.ok === false) {
    const error = envelope.error;
    if (record(error) && (error.code === 'UNKNOWN_COMMAND' || error.code === 'UNKNOWN_FLAG')) return 'unsupported';
    return 'failed';
  }
  if (query.code !== 0) return 'failed';
  if (record(envelope) && envelope.ok === true && !('error' in envelope) && record(envelope.result)) {
    const result = envelope.result;
    const { skills } = result;
    if (!('error' in result) && Array.isArray(skills) && skills.every(skillEntry)) {
      const matches = skills.filter(skill => skill.name === 'orchestration');
      if (matches.length === 0) return 'notInstalled';
      if (matches.length > 1) return 'invalid';
      const [skill] = matches;
      const version = typeof skill.version === 'string' ? skillVersion.exec(skill.version)?.[1] : undefined;
      return { version };
    }
  }
  return 'invalid';
}

export function diagnose(queries: Readonly<Record<Tool, Query>>,
  git: { status: string; action?: string }, skills: Query | undefined, details: boolean) {
  const actions: string[] = [];
  const statuses: string[] = [];
  for (const tool of ['Node.js', 'Git', 'Orca', 'Copilot'] as const) {
    if (tool === 'Git') {
      if (git.action) actions.push(`Git：${git.action}`);
      statuses.push(`Git：${git.status}`);
      continue;
    }
    const query = queries[tool];
    const version = readVersion(tool, query);
    if (version !== undefined) {
      statuses.push(`${tool}：${version}`);
      continue;
    }
    const state = query.kind === 'missing' ? 'missing' : query.code !== 0 ? 'failed' : 'invalid';
    actions.push(`${tool}：${state === 'missing' ? install[tool] : next[state]}`);
    statuses.push(`${tool}：${issue[state]}`);
  }
  const state = skillState(skills);
  if (state === 'failed') {
    actions.push('orchestration Skill：Orca Desktop を起動し、Skill の照会を再試行してください。');
  } else if (state === 'invalid' || state === 'unsupported') {
    actions.push('orchestration Skill：対応する Orca の配布版か確認してください。');
  } else if (state === 'notInstalled') {
    actions.push('orchestration Skill：docs/setup.md を確認してください。');
  }
  statuses.push(`orchestration Skill：${typeof state === 'object' ? `導入済み（${state.version ?? '版情報なし'}）`
    : state === 'unknown' ? '未確認'
    : state === 'notInstalled' ? '未導入'
    : issue[state]}`);
  const lines = details ? [...actions, ...statuses]
    : actions.length ? actions : ['必要なツールと orchestration Skill を確認しました。'];
  return { code: actions.length ? 1 : 0, lines };
}
