import { isModelId, isProjectId } from './init.mjs';
export const schema = `
CREATE TABLE products(
  product TEXT PRIMARY KEY, model TEXT NOT NULL
) STRICT;
CREATE TABLE repos(
  product TEXT REFERENCES products, path TEXT NOT NULL, repo TEXT NOT NULL,
  workspace TEXT NOT NULL, selector TEXT NOT NULL, PRIMARY KEY(product,workspace,repo),
  UNIQUE(product,workspace,path), UNIQUE(product,selector)
) STRICT;
CREATE TABLE tasks(
  id INTEGER PRIMARY KEY, product TEXT NOT NULL REFERENCES products, title TEXT NOT NULL,
  scope TEXT NOT NULL, criteria TEXT NOT NULL, next TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','waiting','completed')),
  result TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL
) STRICT;
CREATE INDEX by_product ON tasks(product,status,updated);
CREATE TABLE dispatches(
  dispatch TEXT PRIMARY KEY, task INTEGER NOT NULL REFERENCES tasks, run TEXT NOT NULL,
  orcaTask TEXT NOT NULL, worker TEXT NOT NULL, requested TEXT NOT NULL, effective TEXT NOT NULL,
  created TEXT NOT NULL
) STRICT;
CREATE TABLE receipts(
  dispatch TEXT PRIMARY KEY REFERENCES dispatches, message TEXT NOT NULL UNIQUE,
  report TEXT NOT NULL, acceptance TEXT NOT NULL, evidence TEXT NOT NULL, created TEXT NOT NULL
) STRICT;
PRAGMA application_id=1331122945;
PRAGMA user_version=1;`;
export function requireInput(ok) {
    if (!ok)
        throw new Error('入力・対象製品・状態・更新版を確認してください。');
}
export function number(value) {
    requireInput(/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)));
    return Number(value);
}
export function hasPlacements(db) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='task_placements'").get());
}
// 受入前は dispatches にまだ行がない。照合済みの割当も全製品で一意に扱う。
export function checkAssignment(db, id, dispatch, run, task) {
    if (!hasPlacements(db))
        return;
    requireInput(!db.prepare(`SELECT 1 FROM task_placements p, json_each(p.snapshot,'$.checks') c
    WHERE json_extract(c.value,'$.dispatch')=? AND
    (p.task<>? OR json_extract(c.value,'$.run') IS NOT ? OR json_extract(c.value,'$.task') IS NOT ?)`)
        .get(dispatch, id, run, task));
}
export function change(db, operation, product, args) {
    requireInput(isProjectId(product) && args.every(v => v.trim() === v && v.length && v.length <= 8192 && !/[\p{Cc}\p{Cf}]/u.test(v)));
    const now = new Date().toISOString();
    if (operation === 'product') {
        requireInput(args.length === 1 && isModelId(args[0]));
        db.prepare('INSERT INTO products VALUES (?,?)').run(product, args[0]);
        return { product };
    }
    if (operation === 'repo' || operation === 'register') {
        // Orca が返した id: には絶対パスが含まれる。手入力の repo は従来どおり制限する。
        const verifiedId = operation === 'register' && args[3]?.startsWith('id:');
        requireInput(args.length === 4 && args.slice(1, verifiedId ? 3 : 4).every(v => !/[\s/\\]/u.test(v)));
        db.prepare('INSERT INTO repos VALUES (?,?,?,?,?)').run(product, ...args);
        return { product };
    }
    if (operation === 'task') {
        requireInput(args.length === 4);
        const row = db.prepare('INSERT INTO tasks(product,title,scope,criteria,next,updated) VALUES (?,?,?,?,?,?)')
            .run(product, ...args, now);
        return { id: row.lastInsertRowid, revision: 1 };
    }
    const [key, version, ...fields] = args;
    const id = number(key), revision = number(version);
    const task = db.prepare("SELECT * FROM tasks WHERE product=? AND id=? AND revision=? AND status!='completed'")
        .get(product, id, revision);
    requireInput(task);
    let status = task.status, next = task.next, result = '', evidence = '';
    switch (operation) {
        case 'progress':
            requireInput(fields.length === 2 && ['active', 'waiting'].includes(fields[0]));
            [status, next] = fields;
            break;
        case 'complete':
            requireInput(fields.length === 2 && !db.prepare('SELECT 1 FROM dispatches LEFT JOIN receipts USING(dispatch) WHERE task=? AND message IS NULL').get(id));
            if (hasPlacements(db)) {
                const row = db.prepare('SELECT snapshot FROM task_placements WHERE task=?').get(id);
                const saved = row && JSON.parse(String(row.snapshot));
                // 待機起動の導入前に保存した案件には standby がない。
                if (saved?.standby !== undefined) {
                    const last = saved.checks?.at(-1);
                    requireInput(saved.standby && last?.action === 'proceed' &&
                        db.prepare('SELECT 1 FROM dispatches WHERE task=? AND dispatch=? AND run=? AND orcaTask=?')
                            .get(id, last.dispatch, last.run, last.task));
                }
            }
            [result, evidence] = fields;
            status = 'completed';
            next = '';
            break;
        case 'dispatch': {
            requireInput(fields.length === 5);
            const model = db.prepare('SELECT model FROM products WHERE product=?').get(product)?.model;
            requireInput(typeof model === 'string');
            const [dispatch, run, orcaTask, worker, effective] = fields;
            checkAssignment(db, id, dispatch, run, orcaTask);
            db.prepare('INSERT INTO dispatches VALUES (?,?,?,?,?,?,?,?)').run(dispatch, id, run, orcaTask, worker, model, effective, now);
            if (effective !== model)
                status = 'waiting';
            break;
        }
        case 'receipt':
            requireInput(fields.length === 5 && db.prepare('SELECT 1 FROM dispatches WHERE dispatch=? AND task=?').get(fields[0], id));
            db.prepare('INSERT INTO receipts VALUES (?,?,?,?,?,?)').run(...fields, now);
            status = 'waiting';
            break;
        default: requireInput(false);
    }
    requireInput(db.prepare('UPDATE tasks SET status=?,next=?,result=?,evidence=?,revision=revision+1,updated=? WHERE product=? AND id=? AND revision=?')
        .run(status, next, result, evidence, now, product, id, revision).changes === 1);
    return { id, revision: revision + 1, status };
}
// 子の識別情報が得られない Git だけを、確認できたフォルダと実パスで管理する。
export const folderSources = `CREATE TABLE IF NOT EXISTS folder_sources(
  product TEXT NOT NULL REFERENCES products, path TEXT NOT NULL, folder TEXT NOT NULL,
  checkout TEXT NOT NULL, repo TEXT, PRIMARY KEY(product,path), UNIQUE(product,checkout)
) STRICT;`;
export function registrations(db) {
    return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='folder_sources'").get()
        ? `(SELECT *, NULL AS checkout FROM repos UNION ALL
        SELECT product,path,repo,folder AS workspace,NULL AS selector,checkout FROM folder_sources)`
        : 'repos';
}
