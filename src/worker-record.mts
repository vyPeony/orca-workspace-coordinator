import { requireInput } from './workspace.mjs';

// 旧 SQLite 台帳は最初の capture と同じトランザクション内で拡張する。
export const contextTable = `
CREATE TABLE IF NOT EXISTS dispatch_context(
  dispatch TEXT PRIMARY KEY REFERENCES dispatches,
  worktree TEXT NOT NULL, selector TEXT NOT NULL, path TEXT NOT NULL,
  agent TEXT NOT NULL, effectiveAgent TEXT, requestedEffort TEXT, effectiveEffort TEXT,
  runtimeModel TEXT, runtimeEffort TEXT, observedState TEXT NOT NULL
) STRICT;`;

function field(value:unknown) {
  requireInput(typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value.length <= 4096 && !/[\p{Cc}\p{Cf}]/u.test(value));
  return value;
}
function optional(value:unknown) {
  return value == null ? null : field(value);
}
export function record(value:unknown):Record<string,unknown> {
  requireInput(value && typeof value === 'object' && !Array.isArray(value));
  const row = value as Record<string,unknown>;
  requireInput(row.error == null && (row.errors == null || (Array.isArray(row.errors) && !row.errors.length)));
  return row;
}
export function extractWorker(reply:unknown, expectedDispatch:string, expectedRun:string, worktree:string) {
  const result = record(reply);
  const dispatch = record(result.dispatch);
  const worker = record(result.worker);
  const options = record(worker.startOptions);
  const launch = record(options.launch);
  const requested = record(launch.requested);
  const effective = launch.effective == null ? {} : record(launch.effective);
  const runtime = options.runtime == null ? {} : record(options.runtime);
  requireInput(!result.server && !result.coordinatedFrom && !result.handedOnTo);
  requireInput(field(dispatch.id) === expectedDispatch && field(dispatch.runId) === expectedRun &&
    worker.dispatchId === expectedDispatch && field(worker.worktreeId) === worktree);
  const admitted = runtime.source === 'admitted';
  return {
    dispatch: expectedDispatch, run: expectedRun, task: field(dispatch.taskId),
    worker: '未確認',
    model: field(requested.model), effective: optional(effective.model) ?? '未確認',
    requestedEffort: optional(requested.effort), effectiveEffort: optional(effective.effort),
    runtimeModel: admitted ? optional(runtime.model) : null,
    runtimeEffort: admitted ? optional(runtime.effort) : null,
    state: field(worker.state), agent: field(requested.agent ?? options.agent), effectiveAgent: optional(effective.agent)
  };
}
