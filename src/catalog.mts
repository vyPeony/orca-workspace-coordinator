const placeholders = /^(?:example-model-id|model-id|placeholder|todo|tbd|unknown|n\/a|未確認|未設定|<[^<>]*>)$/iu;

function isTrimmedString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasErrors(value: Record<string, unknown>): boolean {
  const { error, errors } = value;
  return (error !== undefined && error !== null) ||
    (errors !== undefined && errors !== null && !(Array.isArray(errors) && errors.length === 0));
}

export function readCatalogIds(exitCode: number, agent: string, envelope: unknown) {
  if (!Number.isSafeInteger(exitCode) || (agent !== 'copilot' && agent !== 'codex')) return 'INVALID_ARGS';
  if (exitCode !== 0) return 'ORCA_EXIT_NONZERO';
  if (!isRecord(envelope)) return 'INVALID_ENVELOPE';
  if (envelope.ok !== true) return 'ORCA_NOT_OK';
  if (hasErrors(envelope)) return 'ORCA_ERROR';

  const { result } = envelope;
  if (Array.isArray(result)) return 'AGGREGATE_RESULT';
  if (!isRecord(result)) return 'INVALID_RESULT';
  if (hasErrors(result)) return 'ORCA_ERROR';
  if (result.agent !== agent) return 'AGENT_MISMATCH';
  if (result.origin !== 'probe' && result.origin !== 'live-session') return 'INVALID_ORIGIN';
  if (result.unavailable !== undefined && result.unavailable !== false) return 'UNAVAILABLE';
  if (result.listingInProgress !== undefined && result.listingInProgress !== false) return 'LISTING_IN_PROGRESS';
  if (result.waitExpired !== undefined && result.waitExpired !== false) return 'WAIT_EXPIRED';

  if (!Array.isArray(result.models) || result.models.length === 0) return 'INVALID_MODELS';
  const ids = new Set<string>();
  for (const row of result.models) {
    if (!isRecord(row) || !isTrimmedString(row.id) || !Array.isArray(row.efforts)) return 'INVALID_MODELS';
    if (ids.has(row.id)) return 'DUPLICATE_MODEL_ID';
    ids.add(row.id);
  }
  return ids;
}

// A listing match is evidence of presence only, not launch authorization.
export function evaluateCatalog(exitCode: number, agent: string, model: string, envelope: unknown, effort?: string) {
  if (!isTrimmedString(model) || placeholders.test(model)) return 'INVALID_ARGS';
  const ids = readCatalogIds(exitCode, agent, envelope);
  if (typeof ids === 'string') return ids;
  if (!ids.has(model)) return 'NOT_LISTED';
  if (effort !== undefined) {
    if (!isTrimmedString(effort)) return 'INVALID_ARGS';
    const {result} = envelope as {result:{models:{id:string; efforts:unknown[]; runningOnly?:boolean; effortsKnown?:boolean; levelVariants?:boolean}[]}};
    const selected = result.models.find(row => row.id === model)!;
    if (selected.runningOnly || selected.effortsKnown === false || selected.levelVariants ||
      !selected.efforts.some(choice => isRecord(choice) && choice.value === effort)) return 'EFFORT_NOT_LISTED';
  }
  return 'LISTED';
}
