import { acquireDistributionLock } from './distribution-lock.mjs';
import { evaluateCatalog } from '../dist/catalog.mjs';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, mkdirSync, realpathSync, linkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { change, number, requireInput, schema } from '../dist/workspace.mjs';

import { contextTable, extractWorker, record, hasContext, historyQuery, selectionWarning, verifyCompletion } from '../dist/worker-record.mjs';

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
function invoke(executable,args) {
  requireInput(isAbsolute(executable) && realpathSync.native(executable)===executable &&
    (process.platform==='win32'?/^orca\.exe$/i:/^orca(-ide)?$/).test(basename(executable)));
  const env={...process.env};
  delete env.ORCA_PAIRING_CODE;
  delete env.ORCA_ENVIRONMENT;
  const r=spawnSync(executable,[...args,'--environment','local','--json'],
    {timeout:10000,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],
      env});
  requireInput(!r.error && Number.isInteger(r.status));
  return {exit:r.status,reply:JSON.parse(r.stdout.replace(/^\uFEFF/,''))};
}
function query(executable,args) {
  const {exit,reply}=invoke(executable,args);
  requireInput(exit===0);
  requireInput(record(reply).ok===true);
  return record(reply.result);
}
function identify(executable,repo,folder=false) {
  function lookup(selector) {
    const wt=record(query(executable,['worktree','show','--worktree',selector]).worktree);
    const address=record(wt.address);
    requireInput(wt.isBare===false && wt.isArchived===false && address.environment==='local' &&
      (wt.hostId==null || wt.hostId==='local') && isAbsolute(wt.path) && resolve(wt.path)===repo &&
      typeof wt.repoId==='string' && /^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(wt.repoId) &&
      typeof address.worktree==='string' && (folder
        ? typeof wt.id==='string' && wt.id.length && address.worktree==='id:'+wt.id &&
          wt.hostId==='local' && isAbsolute(wt.taskFolderRoot) && resolve(wt.taskFolderRoot)===repo && Array.isArray(wt.taskFolderMembers)
        : /^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(address.worktree)));
    return wt;
  }
  const wt=lookup('path:'+repo), again=lookup(wt.address.worktree);
  requireInput(wt.id===again.id && wt.repoId===again.repoId && wt.workspaceId===again.workspaceId &&
    wt.address.worktree===again.address.worktree && (!folder ||
      JSON.stringify(wt.taskFolderMembers)===JSON.stringify(again.taskFolderMembers)));
  return wt;
}
async function probe(path,product,[exe,agent,effort,root,...sources]) {
  requireInput(['codex','copilot'].includes(agent) && /^[a-z0-9_-]+$/i.test(effort) &&
    sources.length && new Set(sources).size===sources.length);
  for (const dir of [root,...sources]) requireInput(isAbsolute(dir) && realpathSync.native(dir)===dir);
  const {model,repos}=await retry(()=>{
    const db=open(path,true);
    try {
      db.exec('BEGIN');
      const config=db.prepare('SELECT model FROM products WHERE product=?').get(product);
      requireInput(config);
      const repos=sources.map(source=>{
        const rows=db.prepare('SELECT repo FROM repos WHERE product=? AND path=?').all(product,source);
        requireInput(rows.length===1);
        return rows[0].repo;
      });
      return {...config,repos};
    } finally {db.close();}
  });
  // メンバーの過不足やすり替わりは、モデル照会より前に検出する。
  requireInput(new Set(repos).size===sources.length);
  const folder=identify(exe,root,true);
  const members=folder.taskFolderMembers;
  requireInput(members.length===sources.length);
  const children=sources.map((source,index)=>{
    const matches=members.filter(m=>m.kind==='git' && isAbsolute(m.sourcePath) && resolve(m.sourcePath)===source);
    requireInput(matches.length===1 && matches[0].repoId===repos[index]);
    const checkout=matches[0].checkoutPath;
    requireInput(isAbsolute(checkout) && realpathSync.native(checkout)===resolve(checkout) &&
      !outside(root,checkout) && resolve(checkout)!==root);
    const wt=identify(exe,resolve(checkout));
    requireInput(wt.hostId==='local' && wt.repoId===repos[index]);
    return wt;
  });
  requireInput(new Set(children.map(w=>w.address.worktree)).size===children.length);
  function check(wt) {
    const {exit,reply}=invoke(exe,['agent','models','--agent',agent,'--worktree',wt.address.worktree]);
    const code=reply?.error?.code;
    if (reply?.ok===false && ['resource_server_mismatch','model_catalog_unavailable','selector_ambiguous',
      'selector_not_found','agent_unconfigured'].includes(code)) return code;
    return evaluateCatalog(exit,agent,model,reply,effort);
  }
  const common=check(folder), results=children.map(check);
  if (common!=='LISTED' || results.some(value=>value!=='LISTED')) process.exitCode=1;
  return {common, members:results};
}
const operations=['setup','init','restore','dashboard','probe','list','pending','show','backup',
  'product','register','repo','task','progress','complete','dispatch','capture','receipt','accept'];
async function main([op,product,...args]) {
  requireInput(Number(process.versions.node.split('.')[0])>=26);
  checkRoot(home);
  const path=join(home,file);
  if (op==='probe') return probe(path,product,args);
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
      const wt=identify(args[0],repo);
      imports.push([repo,wt.repoId,wt.workspaceId??'未確認',wt.address.worktree]);
    }
  }
  let capture;
  if (op==='capture' || op==='accept') {
    const [key,version,exe,dispatch,run,repo,message]=args;
    requireInput((op==='capture'?args.length===6:args.length===10) && [dispatch,run].every(v=>/^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(v)) &&
      isAbsolute(repo) && realpathSync.native(repo)===repo);
    const target=await retry(()=>{
      const db=open(path,true);
      try {
        const rows=db.prepare(`SELECT r.*,p.model FROM tasks t JOIN products p USING(product) JOIN repos r USING(product)
          WHERE t.product=? AND t.id=? AND t.revision=? AND t.status!='completed' AND r.path=?`)
          .all(product,number(key),number(version),repo);
        requireInput(rows.length===1);
        return rows[0];
      } finally { db.close(); }
    });
    const wt=identify(exe,repo);
    requireInput(wt.hostId==='local' && wt.repoId===target.repo && wt.address.worktree===target.selector &&
      (wt.workspaceId??'未確認')===target.workspace);
    const reply=query(exe,['orchestration','worker-show','--dispatch',dispatch,'--full']);
    const data=extractWorker(reply,dispatch,run,wt.id);
    requireInput(data.requested===target.model);
    if (op==='accept') {
      requireInput(!selectionWarning(data) && message.trim());
      verifyCompletion(reply,query(exe,['orchestration','inbox','--run',run,'--full']),message);
    }
    capture={data,target,worktree:wt.id};
  }
  const reading=op==='list' || op==='show' || op==='pending';
  requireInput(operations.includes(op));
  return retry(()=>{
    const db=open(path,reading);
    try {
      if (reading) {
        requireInput(product && args.length===(op==='show'?1:0));
        db.exec('BEGIN');
        const config=db.prepare('SELECT * FROM products WHERE product=?').get(product);
        requireInput(config);
        if (op==='pending') {
          const tasks=db.prepare(`SELECT id,title,status,revision,updated FROM tasks
            WHERE product=? AND status IN ('active','waiting') ORDER BY updated DESC,id DESC`).all(product);
          return {product,tasks};
        }
        if (op==='list') return { ...config,repos:db.prepare('SELECT * FROM repos WHERE product=?').all(product),
          tasks:db.prepare('SELECT * FROM tasks WHERE product=? ORDER BY updated DESC').all(product) };
        const task=db.prepare('SELECT * FROM tasks WHERE product=? AND id=?').get(product,number(args[0]));
        requireInput(task);
        const dispatches=db.prepare(historyQuery(hasContext(db),false)).all(task.id);
        return {...task,model:config.model,dispatches};
      }
      if (op==='backup') { requireInput(!product); return {backup:backup(db,true)}; }
      requireInput(product);
      backup(db,false);
      if (imports.length>1 || (capture && !hasContext(db))) backup(db,true);
      db.exec('BEGIN IMMEDIATE');
      let result;
      if (capture) {
        const {data:d,target,worktree}=capture;
        requireInput(db.prepare('SELECT 1 FROM repos JOIN products USING(product) WHERE product=? AND path=? AND selector=? AND repo=? AND workspace=? AND model=?')
          .get(product,target.path,target.selector,target.repo,target.workspace,d.requested));
        db.exec(contextTable);
        result=change(db,'dispatch',product,[args[0],args[1],d.dispatch,d.run,d.task,d.worker,d.effective]);
        db.prepare('INSERT INTO dispatch_context VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(d.dispatch,worktree,
          target.selector,target.path,d.agent,d.effectiveAgent,d.requestedEffort,d.effectiveEffort,d.runtimeModel,d.runtimeEffort,d.state);
        if (op==='accept') {
          const [message,report,conclusion,evidence]=args.slice(6);
          result=change(db,'receipt',product,[args[0],String(result.revision),d.dispatch,message,report,conclusion,evidence]);
          result=change(db,'complete',product,[args[0],String(result.revision),conclusion,evidence]);
        } else if (selectionWarning(d)) {
          db.prepare("UPDATE tasks SET status='waiting' WHERE id=?").run(result.id);
          result.status='waiting';
        }
      } else result=imports.length ? imports.map(row=>change(db,'repo',product,row)) : change(db,op,product,args);
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  });
}
function failure(error,op) {
  if (error.message.startsWith('別の更新または初期化')) return error.message;
  if (!operations.includes(op)) return '操作名を確認してください。使用可能な操作は '+operations.join(', ')+' です。';
  if (Number(process.versions.node.split('.')[0])<26) return 'Node.js 26 以上が必要です。';
  if (['EACCES','EPERM','EROFS','ERR_ACCESS_DENIED'].includes(error.code) || (error.errcode & 255)===8)
    return 'アクセスが拒否されたか、読み取り専用です。保存先と操作権限を確認し、更新前に対象の状態を再照合してください。';
  if ((error.errcode & 255)===5) return 'DB が使用中です。状態を再確認してください。';
  if (op==='accept') return '一括受入を中止しました。show で版と保存状態を確認し、対象・起動記録・完了通知・未報告の割当を照合してください。';
  if (op==='probe') return '診断を中止しました。製品登録、作業場所、対象メンバー、Orca の応答を確認してください。';
  return '処理を中止しました。保存先、入力、重複、更新版を確認してください。';
}
try {
  const dotGit=join(distribution,'.git');
  const release=process.argv[2]==='setup' && lstatSync(dotGit,{throwIfNoEntry:false})?.isDirectory()
    ? acquireDistributionLock(dotGit) : undefined;
  let result;
  try { result=await main(process.argv.slice(2)); }
  finally { release?.(); }
  if (result) console.log(JSON.stringify(result));
} catch(error) {
  console.error(failure(error,process.argv[2]));
  process.exitCode=1;
}
