type Outcome = readonly [0 | 1 | 2, string];
const invalid = [2, '未確認：一覧を確認できません。'] as const;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function listedRow(row: unknown): row is Record<string, unknown> {
  return record(row) && nonblank(row.id) && nonblank(row.name);
}

function botRow(row: unknown): row is Record<string, unknown> {
  if (!listedRow(row) || !nonblank(row.agent) || typeof row.paused !== 'boolean') return false;
  const { server } = row;
  return server === undefined || (record(server) && nonblank(server.name) && nonblank(server.on));
}

function skillRow(row: unknown): row is Record<string, unknown> {
  return listedRow(row) && nonblank(row.sourceKind) && typeof row.sourceLabel === 'string'
    && Array.isArray(row.providers) && row.providers.every(nonblank);
}

// 構文は JSON.parse で検証済み。各オブジェクトで同じキーの上書きだけを検出する。
function hasDuplicateKeys(text: string): boolean {
  const objects: Set<string>[] = [];
  for (const [token, quoted, colon] of text.matchAll(/("(?:[^"\\]|\\.)*")([ \t\r\n]*:)?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (colon) {
      const key: string = JSON.parse(quoted);
      const keys = objects[objects.length - 1];
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

function checkSkill(skills: unknown): Outcome {
  if (!Array.isArray(skills) || !skills.every(skillRow)) return invalid;
  const matches = skills.filter((skill) => skill.name === 'orchestration');
  if (matches.length === 0) return [1, 'orca skills get orchestration --full'];
  if (matches.length > 1) return [1, '未確認：Orca の画面で同名の Skill を確認してください。'];
  return [0, '一覧で orchestration を検出しました。Agent が認識しているかは別途確認してください。'];
}

function checkBot(result: Record<string, unknown>, id: string): Outcome {
  const { bots, unreachable } = result;
  if (!Array.isArray(bots) || !bots.every(botRow)) return invalid;
  if (unreachable !== undefined && (!Array.isArray(unreachable) || unreachable.length !== 0)) return invalid;
  const matches = bots.filter((bot) => bot.id === id);
  if (matches.length !== 1) return [1, '未確認：Orca の画面で対象の Bot を確認してください。'];
  const { server, agent, paused } = matches[0];
  if (server !== undefined) {
    return [1, '対象の Bot は別の PC にあります。その PC の Orca の画面で確認してください。'];
  }
  const checks = [];
  if (agent !== 'copilot') checks.push('Agent が GitHub Copilot か');
  if (paused !== false) checks.push('一時停止中でないか');
  return checks.length ? [1, `Orca の画面で対象 Bot の${checks.join('、')}確認してください。`] : [0, ''];
}

export function checkSetup(args: readonly string[], readInput: () => string): Outcome {
  const skillMode = args.length === 1 && args[0] === '--skill';
  const [mode, id] = args;
  if (!skillMode && (args.length !== 2 || mode !== '--bot' || !nonblank(id) || id.startsWith('--'))) return invalid;

  let envelope: unknown;
  try {
    const text = readInput();
    envelope = JSON.parse(text);
    if (hasDuplicateKeys(text)) return invalid;
  } catch {
    return invalid;
  }
  if (!record(envelope) || envelope.ok !== true || 'error' in envelope) return invalid;
  const { result } = envelope;
  if (!record(result) || 'error' in result || (skillMode ? 'bots' in result : 'skills' in result)) return invalid;
  return skillMode ? checkSkill(result.skills) : checkBot(result, id);
}
