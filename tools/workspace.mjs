import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, mkdirSync, realpathSync, linkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { change, number, requireInput, schema } from '../dist/workspace.mjs';

process.umask(0o077);
const home = process.env.OWC_HOME ?? join(homedir(), '.orca-coordinator');
const file = 'workspace.db';
const distribution = realpathSync(fileURLToPath(new URL('../',import.meta.url)));
function outside(parent, child) {
  const p = relative(parent,child);
  return isAbsolute(p) || p === '..' || p.startsWith('..'+sep);
}
function checkRoot(path) {
  requireInput(isAbsolute(path) && resolve(path) === path && dirname(path) !== path &&
    (process.platform !== 'win32' || /^[A-Za-z]:\\/.test(path)));
  requireInput(outside(distribution,path) && outside(path,distribution));
  for (let dir=path;;dir=dirname(dir)) {
    if (existsSync(dir)) requireInput(realpathSync.native(dir) === dir && !existsSync(join(dir,'.git')));
    if (dir===dirname(dir)) break;
  }
}
function open(path,readOnly) {
  const stat = lstatSync(path);
  requireInput(stat.isFile() && stat.nlink===1 && realpathSync.native(path)===path);
  const db = new DatabaseSync(path,{readOnly,timeout:0});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
    requireInput(db.prepare('PRAGMA application_id').get().application_id===1331122945 &&
      db.prepare('PRAGMA user_version').get().user_version===1);
    return db;
  } catch(error) { db.close(); throw error; }
}
function copy(db,path) {
  const temp=join(dirname(path),randomUUID()+'.tmp');
  try {
    db.prepare('VACUUM INTO ?').run(temp);
    const check=open(temp,true);
    try {
      requireInput(check.prepare('PRAGMA integrity_check').get().integrity_check==='ok' &&
        !check.prepare('PRAGMA foreign_key_check').get());
    } finally { check.close(); }
    linkSync(temp,path);
  } finally { rmSync(temp,{force:true}); }
}
function backup(db, manual) {
  const dir=join(home,'Backups');
  mkdirSync(dir,{mode:0o700,recursive:true});
  requireInput(realpathSync.native(dir)===dir);
  const name = manual ? randomUUID()+'.db' : new Date().toISOString().slice(0,10)+'.db';
  const path=join(dir,name);
  if (!existsSync(path)) {
    try { copy(db,path); }
    catch(error) { if (manual || error.code!=='EEXIST') throw error; }
  }
  const check=open(path,true);
  check.close();
  return name;
}
async function retry(fn) {
  const end=performance.now()+5000;
  for (let i=0;;i++) {
    try { return fn(); }
    catch(error) {
      const remaining=end-performance.now();
      if ((error.errcode & 255)!==5 || remaining<=0 || i>=100) throw error;
      await delay(Math.min(50,remaining));
    }
  }
}
async function main([op,product,...args]) {
  requireInput(Number(process.versions.node.split('.')[0])>=26);
  checkRoot(home);
  const path=join(home,file);
  if (op==='setup') {
    requireInput(product===undefined);
    const {createInterface}=await import('node:readline');
    const rl=createInterface({input:process.stdin,output:process.stdout});
    const lines=rl[Symbol.asyncIterator]();
    const ask=async prompt=>{
      process.stdout.write(prompt);
      return (await lines.next()).value?.trim();
    };
    try {
      console.log('SQLite 専用。旧台帳は読み込みません。保存先',home);
      const name=await ask('製品名（空行で中止）> ');
      if (!name) return;
      const model=await ask('Worker モデル ID > ');
      const {isProjectId,isModelId}=await import('../dist/init.mjs');
      requireInput(isProjectId(name) && model && isModelId(model));
      if (await ask('この製品を新規登録しますか（yes）> ')!=='yes') return;
      if (!existsSync(home)) await main(['init']);
      return await main(['product',name,model]);
    } finally { rl.close(); }
  }
  if (op==='init') {
    requireInput(!product && !existsSync(home));
    mkdirSync(home,{mode:0o700});
    const db=new DatabaseSync(path);
    try { db.exec('BEGIN;'+schema+'COMMIT;'); } finally { db.close(); }
    return {initialized:true};
  }
  if (op==='restore') {
    requireInput(args.length===1 && /^(?:\d{4}-\d\d-\d\d|[a-f0-9-]{36})\.db$/.test(product));
    checkRoot(args[0]);
    const db=open(join(home,'Backups',product),true);
    try {
      mkdirSync(args[0],{mode:0o700});
      copy(db,join(args[0],file));
    } finally { db.close(); }
    return {restored:true};
  }
  if (op==='dashboard') {
    requireInput(product===undefined || (product==='--open' && !args.length));
    const {serve}=await import('./workspace-dashboard.mjs');
    return serve(open(path,true),Boolean(product));
  }
  // Orca の応答待ち中は DB を開かない。パスで照会し、返された識別子でも再照会する。
  const imports=[];
  if (op==='register' || op==='repo') {
    const paths=op==='register'?args.slice(1):[args[0]];
    requireInput(paths.length);
    for (const repo of paths) {
      requireInput(isAbsolute(repo) && realpathSync.native(repo)===repo && outside(home,repo) && outside(repo,home) &&
        outside(distribution,repo) && outside(repo,distribution) && lstatSync(join(repo,'.git')).isDirectory());
      if (op==='repo') continue;
      const executable=args[0];
      requireInput(isAbsolute(executable) && realpathSync.native(executable)===executable &&
        (process.platform==='win32'?/^orca\.exe$/i:/^orca(-ide)?$/).test(basename(executable)));
      function lookup(selector) {
        const r=spawnSync(executable,['worktree','show','--worktree',selector,'--json'],
          {timeout:10000,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']});
        requireInput(!r.error && r.status===0);
        const reply=JSON.parse(r.stdout.replace(/^\uFEFF/,''));
        const wt=reply.result?.worktree;
        requireInput(reply.ok===true && [reply,reply.result,wt,wt?.address].every(x=>x && x.error==null &&
          (x.errors==null || (Array.isArray(x.errors) && !x.errors.length))) &&
          wt.isBare===false && wt.isArchived===false && wt.address.environment==='local' &&
          isAbsolute(wt.path) && resolve(wt.path)===repo && typeof wt.repoId==='string' &&
          /^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(wt.repoId) &&
          /^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(wt.address.worktree));
        return [repo,wt.repoId,wt.workspaceId??'未確認',wt.address.worktree];
      }
      const row=lookup('path:'+repo);
      requireInput(JSON.stringify(row)===JSON.stringify(lookup(row[3])));
      imports.push(row);
    }
  }
  const reading=op==='list' || op==='show';
  requireInput(reading || ['backup','product','register','repo','task','progress','complete','dispatch','receipt'].includes(op));
  return retry(()=>{
    const db=open(path,reading);
    try {
      if (reading) {
        requireInput(product && args.length===(op==='show'?1:0));
        db.exec('BEGIN');
        const config=db.prepare('SELECT * FROM products WHERE product=?').get(product);
        requireInput(config);
        if (op==='list') return { ...config,repos:db.prepare('SELECT * FROM repos WHERE product=?').all(product),
          tasks:db.prepare('SELECT * FROM tasks WHERE product=? ORDER BY updated DESC').all(product) };
        const task=db.prepare('SELECT * FROM tasks WHERE product=? AND id=?').get(product,number(args[0]));
        requireInput(task);
        return {...task,dispatches:db.prepare('SELECT d.*,r.message,r.report,r.acceptance,r.evidence,r.created AS received FROM dispatches d LEFT JOIN receipts r USING(dispatch) WHERE task=? ORDER BY d.created').all(task.id)};
      }
      if (op==='backup') { requireInput(!product); return {backup:backup(db,true)}; }
      requireInput(product);
      backup(db,false);
      if (imports.length>1) backup(db,true);
      db.exec('BEGIN IMMEDIATE');
      const result=imports.length ? imports.map(row=>change(db,'repo',product,row)) : change(db,op,product,args);
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  });
}
try {
  const result=await main(process.argv.slice(2));
  if (result) console.log(JSON.stringify(result));
} catch(error) {
  console.error((error.errcode & 255)===5 ? 'DB が使用中です。状態を再確認してください。' :
    '処理を中止しました。Node.js 26 以上、保存先、入力、重複、更新版を確認してください。');
  process.exitCode=1;
}
