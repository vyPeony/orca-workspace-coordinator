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
    requested: field(requested.model), effective: optional(effective.model) ?? '未確認',
    requestedEffort: optional(requested.effort), effectiveEffort: optional(effective.effort),
    runtimeModel: admitted ? optional(runtime.model) : null,
    runtimeEffort: admitted ? optional(runtime.effort) : null,
    state: field(worker.state), agent: field(requested.agent ?? options.agent), effectiveAgent: optional(effective.agent)
  };
}

export function hasContext(db:{prepare(sql:string):{get():unknown}}) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='dispatch_context'").get());
}

// 閲覧画面には再照会専用のセレクターを渡さない。
export function historyQuery(context:boolean, dashboard:boolean) {
  return `SELECT d.*,r.message,r.report,r.acceptance,r.evidence,r.created AS received
    ${context?',c.path,c.agent,c.effectiveAgent,c.requestedEffort,c.effectiveEffort,c.runtimeModel,c.runtimeEffort,c.observedState':''}
    ${context && !dashboard?',c.worktree,c.selector':''}
    FROM dispatches d LEFT JOIN receipts r USING(dispatch)
    ${context?'LEFT JOIN dispatch_context c USING(dispatch)':''}
    WHERE task=? ORDER BY d.created ${dashboard?'DESC':'ASC'}`;
}

type Selection = {
  requested:string; effective:string; agent?:string; effectiveAgent?:string|null;
  requestedEffort?:string|null; effectiveEffort?:string|null;
  runtimeModel?:string|null; runtimeEffort?:string|null;
};
export function selectionWarning(d:Selection) {
  const differs=(expected?:string|null,actual?:string|null)=>expected && actual && actual!=='未確認' && actual!==expected;
  if (differs(d.requested,d.effective) || differs(d.agent,d.effectiveAgent) ||
      differs(d.requestedEffort,d.effectiveEffort) || differs(d.requested,d.runtimeModel) ||
      differs(d.requestedEffort,d.runtimeEffort)) return 'Agent・モデル・推論強度のいずれかが要求と異なります';
  if (d.effective==='未確認' || (d.agent && (!d.effectiveAgent || !d.requestedEffort || !d.effectiveEffort)))
    return '起動情報に欠けている項目があります';
  return null;
}

// 受入判断は呼び出し側で済ませる。Orca の成功だけで案件を完了しない。
export function verifyCompletion(reply:unknown,inbox:unknown,message:string) {
  const result=record(reply), dispatch=record(result.dispatch), worker=record(result.worker);
  requireInput(dispatch.status==='completed' && dispatch.failureCount===0 &&
    worker.state==='succeeded' && worker.stage==='settled');
  const rows=record(inbox).messages;
  requireInput(Array.isArray(rows));
  const matches=rows.filter(row=>row?.id===message);
  requireInput(matches.length===1);
  const row=record(matches[0]);
  const payload=record(typeof row.payload==='string'?JSON.parse(row.payload):row.payload);
  requireInput(row.type==='worker_done' && row.run_id===dispatch.runId &&
    field(row.from_handle)===dispatch.assigneeHandle && row.from_handle===worker.agentTerminalHandle &&
    payload.dispatchId===dispatch.id && payload.taskId===dispatch.taskId && payload.outcome==='succeeded');
}

// 既存のタスク番号に、準備時点の構成を一度だけ関連付ける。
export const placementTable = `CREATE TABLE IF NOT EXISTS task_placements(
  task INTEGER PRIMARY KEY REFERENCES tasks, snapshot TEXT NOT NULL
) STRICT;`;

export function hasPlacements(db:{prepare(sql:string):{get():unknown}}) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_placements'").get());
}

export function completionId(reply:unknown,inbox:unknown) {
  const dispatch=record(record(reply).dispatch);
  const rows=record(inbox).messages;
  requireInput(Array.isArray(rows));
  const matches=rows.filter(row=>{
    if (row?.type!=='worker_done' || row.run_id!==dispatch.runId) return false;
    const payload=typeof row.payload==='string'?JSON.parse(row.payload):row.payload;
    return payload?.dispatchId===dispatch.id;
  });
  requireInput(matches.length===1);
  return field(matches[0].id);
}

// 一致・明確な不一致・観測不足を分ける。要求値だけでは開始しない。
export function modelDecision(d:ReturnType<typeof extractWorker>,expected:{agent:string;model:string;effort:string}) {
  const pairs=[
    [d.agent,expected.agent],[d.requested,expected.model],[d.requestedEffort,expected.effort],
    [d.effectiveAgent,expected.agent],[d.effective,expected.model],[d.effectiveEffort,expected.effort],
    [d.runtimeModel,expected.model],[d.runtimeEffort,expected.effort]
  ];
  if (pairs.some(([value,want])=>value && value!=='未確認' && value!==want)) return 'stop';
  return pairs.every(([value,want])=>value && value!=='未確認' && value===want) ? 'proceed' : 'hold';
}
