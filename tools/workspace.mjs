import { acquireDistributionLock } from './distribution-lock.mjs';
import { evaluateCatalog } from '../dist/catalog.mjs';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, lstatSync, mkdirSync, realpathSync, linkSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { change, checkAssignment, number, requireInput, schema, folderSources, registrations } from '../dist/workspace.mjs';

import { contextTable, extractWorker, record, hasContext, historyQuery, selectionWarning, verifyCompletion,
  placementTable, hasPlacements, completionId, modelDecision } from '../dist/worker-record.mjs';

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
// 区切りの表記だけを揃え、リンク経由で別の場所を指す入力は許可しない。
function localPath(value) {
  requireInput(isAbsolute(value) && (process.platform!=='win32' || /^[a-z]:[\\/]/i.test(value)));
  const path=resolve(value);
  requireInput(realpathSync.native(value)===path);
  return path;
}
function invoke(executable,args) {
  executable=localPath(executable);
  requireInput((process.platform==='win32'?/^orca\.exe$/i:/^orca(-ide)?$/).test(basename(executable)));
  const env={...process.env};
  delete env.ORCA_PAIRING_CODE;
  delete env.ORCA_ENVIRONMENT;
  const r=spawnSync(executable,[...args,'--environment','local','--json'],
    {timeout:10000,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],
      env});
  requireInput(!r.error && Number.isInteger(r.status));
  return {exit:r.status,reply:JSON.parse(r.stdout.replace(/^\uFEFF/,''))};
}
function query(executable,args,optional=false) {
  const {exit,reply}=invoke(executable,args);
  if (optional && exit===1 && reply?.ok===false && reply.error?.code==='selector_not_found' && reply.result==null) return null;
  requireInput(exit===0);
  requireInput(record(reply).ok===true);
  return record(reply.result);
}
function identify(executable,repo,folder=false,optional=false) {
  function lookup(selector) {
    const result=query(executable,['worktree','show','--worktree',selector],optional && selector.startsWith('path:'));
    if (!result) return null;
    const wt=record(result.worktree);
    const address=record(wt.address);
    const byId=wt.hostId==='local' && typeof wt.id==='string' && wt.id.length>0 && address.worktree==='id:'+wt.id;
    const byIdentity=typeof address.worktree==='string' && /^identity:wt2:local:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(address.worktree);
    requireInput(wt.isBare===false && wt.isArchived===false && address.environment==='local' &&
      (wt.hostId==null || wt.hostId==='local') && isAbsolute(wt.path) && resolve(wt.path)===repo &&
      validRepo(wt.repoId) && (byId || byIdentity));
    if (folder) requireInput(wt.hostId==='local' && typeof wt.id==='string' && wt.id.length && isAbsolute(wt.taskFolderRoot) &&
      resolve(wt.taskFolderRoot)===repo && Array.isArray(wt.taskFolderMembers));
    else requireInput(wt.taskFolderRoot==null && wt.taskFolderMembers==null);
    return wt;
  }
  const wt=lookup('path:'+repo);
  if (!wt) return null;
  const again=lookup(wt.address.worktree);
  requireInput(wt.id===again.id && wt.repoId===again.repoId && wt.workspaceId===again.workspaceId &&
    wt.address.worktree===again.address.worktree && (!folder ||
      isDeepStrictEqual(new Set(wt.taskFolderMembers),new Set(again.taskFolderMembers))));
  return wt;
}
function validRepo(id) {
  return typeof id==='string' && /^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(id);
}

class CheckFailure extends Error {}
function checkStage(stage,check) {
  try { return check(); }
  catch (error) {
    if (error instanceof CheckFailure || (error.errcode & 255)===5) throw error;
    throw new CheckFailure(stage);
  }
}
function registration(db,product,source) {
  const rows=db.prepare(`SELECT * FROM ${registrations(db)} WHERE product=? AND path=?`).all(product,source);
  requireInput(rows.length===1);
  return rows[0];
}

function folderChildren(exe,root,target,sources,repos,directCount=sources.length) {
  const members=target.taskFolderMembers;
  requireInput(members.length===sources.length && new Set(sources).size===sources.length);
  const children=sources.map((source,i)=>checkStage('メンバー構成 '+(i+1),()=>{
    const matches=members.filter(m=>m.kind==='git' && isAbsolute(m.sourcePath) && resolve(m.sourcePath)===source);
    requireInput(matches.length===1);
    const {checkoutPath,repoId,gitdirPath}=matches[0];
    const checkout=localPath(checkoutPath);
    requireInput(!outside(root,checkout) && checkout!==root);
    const saved=repos?.[i];
    requireInput(repoId==null || (validRepo(repoId) && (!saved?.repo || saved.repo===repoId)));
    if (saved?.checkout) requireInput(saved.workspace===target.address.worktree && saved.checkout===checkout);
    if (!repos || repoId==null || saved?.checkout) {
      checkStage('Git 双方向リンク '+(i+1),()=>verifyLinkedGit(source,checkout,gitdirPath));
    }
    const optional=i>=directCount || Boolean(saved?.checkout);
    const wt=checkStage('子の照会 '+(i+1),()=>identify(exe,checkout,false,optional));
    if (!wt) {
      if (repos) throw new CheckFailure('子の照会 '+(i+1)+'（selector_not_found、モデル照会前に停止）');
      return {path:checkout,repoId:repoId??null};
    }
    requireInput(wt.hostId==='local' && (repoId==null || wt.repoId===repoId) &&
      (!saved?.repo || wt.repoId===saved.repo));
    return wt;
  }));
  const ids=children.map(w=>w.repoId).filter(Boolean);
  const selectors=children.map(w=>w.address?.worktree).filter(Boolean);
  requireInput(new Set(children.map(w=>resolve(w.path))).size===children.length &&
    new Set(selectors).size===selectors.length && new Set(ids).size===ids.length);
  return children;
}

// 元の Git が単独で照会できない場合は、Git 自身のリンクも双方向で確認する。
function verifyLinkedGit(source,checkout,gitdirPath) {
  const marker=join(checkout,'.git');
  function line(file) {
    const stat=lstatSync(file);
    requireInput(stat.isFile() && stat.size<=32768);
    return readFileSync(file,'utf8').replace(/\r?\n$/,'');
  }
  const link=line(marker);
  requireInput(link.startsWith('gitdir: '));
  const gitdir=realpathSync.native(resolve(checkout,link.slice(8)));
  if (gitdirPath!=null) requireInput(isAbsolute(gitdirPath) && resolve(gitdirPath)===gitdir);
  const original=join(source,'.git');
  requireInput(dirname(gitdir)===join(original,'worktrees') &&
    realpathSync.native(resolve(gitdir,line(join(gitdir,'commondir'))))===original &&
    realpathSync.native(resolve(gitdir,line(join(gitdir,'gitdir'))))===marker);
}

async function locate(path,product,exe,root,sources) {
  root=localPath(root);
  sources=sources.map(localPath);
  const multi=sources.length>0;
  const paths=multi?sources:[root];
  requireInput(new Set(paths).size===paths.length);
  const {model,repos}=await retry(()=>{
    const db=open(path,true);
    try {
      db.exec('BEGIN');
      const config=db.prepare('SELECT model FROM products WHERE product=?').get(product);
      requireInput(config);
      return {...config,repos:paths.map(source=>registration(db,product,source))};
    } finally {db.close();}
  });
  const ids=repos.map(r=>r.repo).filter(Boolean);
  requireInput(new Set(ids).size===ids.length && (multi || !repos[0].checkout));
  const target=identify(exe,root,multi);
  requireInput(target.hostId==='local');
  let children;
  if (!multi) {
    const [r]=repos;
    requireInput(target.repoId===r.repo && target.address.worktree===r.selector &&
      (target.workspaceId??'未確認')===r.workspace);
    children=[target];
  } else {
    children=folderChildren(exe,root,target,sources,repos);
  }
  return {model,repos,target,children,multi};
}
function diagnose(exe,agent,effort,{model,target,children,multi}) {
  requireInput(['codex','copilot'].includes(agent) && typeof effort==='string' && /^[a-z0-9_-]+$/i.test(effort));
  function check(wt) {
    const {exit,reply}=invoke(exe,['agent','models','--agent',agent,'--worktree',wt.address.worktree]);
    const code=reply?.error?.code;
    if (exit===1 && reply?.ok===false && reply.result==null && reply.errors==null && ['resource_server_mismatch','model_catalog_unavailable','selector_ambiguous',
      'selector_not_found','agent_unconfigured'].includes(code)) return code;
    return evaluateCatalog(exit,agent,model,reply,effort);
  }
  const common=check(target), members=multi?children.map(check):[];
  const ready=common==='LISTED' && members.every(value=>value==='LISTED');
  return {common,members,ready};
}
function placementOf({target,children,multi,repos,model}) {
  const members=children.map((w,i)=>{
    requireInput(typeof w.branch==='string' && w.branch.length && typeof w.head==='string' && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(w.head));
    return {source:repos[i].path,repo:w.repoId,checkout:resolve(w.path),selector:w.address.worktree,
      branch:w.branch.replace(/^refs\/heads\//,''),head:w.head};
  });
  return {root:resolve(target.path),selector:target.address.worktree,multi,model,members};
}
function confirmRegistration(db,product,{repos,model}) {
  requireInput(db.prepare('SELECT model FROM products WHERE product=?').get(product)?.model===model);
  for(const r of repos) {
    const row=registration(db,product,r.path);
    requireInput(row.selector===r.selector && row.repo===r.repo && row.workspace===r.workspace && (row.checkout??null)===(r.checkout??null));
  }
}
function dispatchTime(dispatch) {
  const started=dispatch?.dispatchedAt;
  requireInput(typeof started==='string');
  return Date.parse(started.includes('T')?started:started.replace(' ','T')+'Z');
}
// 副作用のある Orca 操作は Bot が行う。同じ判断を再発行しない。
function checkLaunch(saved,data,{worker,dispatch,terminalResource}) {
  const checks=(saved.checks ??= []);
  const last=checks.at(-1);
  requireInput(data.agent===saved.agent && data.requestedEffort===saved.effort);
  const ownedHere=Boolean(worker.agentTerminalHandle) && terminalResource?.ownerDispatchId===data.dispatch &&
    terminalResource.originDispatchId===data.dispatch && terminalResource.worktreeId===worker.worktreeId &&
    terminalResource.terminalHandle===worker.agentTerminalHandle;
  if (last?.action==='stop') {
    requireInput(last.dispatch===data.dispatch && last.run===data.run && last.task===data.task);
    const stopped=ownedHere && terminalResource.ownershipState==='released' && terminalResource.releaseState==='released' &&
      worker.state==='stopped' && worker.stage==='process_stopped' &&
      dispatch.status==='failed' && dispatch.lastFailure==='stopped';
    last.stopped=stopped;
    if (stopped) last.stoppedAt=Math.floor(Date.now()/1000)*1000;
    last.action=stopped && checks.length===1?'replace':'hold';
    return last.action;
  }
  requireInput(last ? checks.length===1 && last.action==='replace' && last.run===data.run &&
    last.dispatch!==data.dispatch && last.task===data.task && dispatch.retryOfDispatchId===last.dispatch &&
    dispatchTime(dispatch)>=last.stoppedAt : dispatch.retryOfDispatchId==null);
  requireInput(dispatch.followUpOf==null);
  const ready=ownedHere && terminalResource.ownershipState==='owned' && terminalResource.releaseState==='not_requested' &&
    worker.startOptions.terminal==null && worker.state==='ready' && dispatch.status==='dispatched' && dispatch.failureCount===0 &&
    worker.agentTerminalHandle===dispatch.assigneeHandle;
  const action=ready?modelDecision(data,saved):'hold';
  checks.push({...data,action});
  return action;
}
const operations=['setup','init','restore','dashboard','probe','targets','prepare','list','pending','show','backup',
  'product','register','repo','task','progress','complete','dispatch','capture','receipt','accept','check-worker'];
async function main([op,product,...args]) {
  requireInput(Number(process.versions.node.split('.')[0])>=26);
  const assigned=process.env.OWC_PRODUCT;
  if (assigned!==undefined && (!assigned || product!==assigned ||
      ['setup','init','restore','dashboard','backup','product','register','repo'].includes(op))) {
    throw new Error('OWC_PRODUCT');
  }
  checkRoot(home);
  const path=join(home,file);
  if (op==='probe') {
    const [exe,agent,effort,root,...sources]=args;
    requireInput(sources.length);
    const {common,members,ready}=diagnose(exe,agent,effort,await locate(path,product,exe,root,sources));
    if (!ready) process.exitCode=1;
    return {common,members};
  }
  if (op==='setup') {
    requireInput(product===undefined);
    const {createInterface}=await import('node:readline');
    const {isProjectId,isModelId,isSafeCell}=await import('../dist/init.mjs');
    const rl=createInterface({input:process.stdin,output:process.stdout});
    const lines=rl[Symbol.asyncIterator]();
    const ask=async prompt=>{
      process.stdout.write(prompt);
      return (await lines.next()).value?.trim();
    };
    const askValid=async (prompt,valid,reason)=>{
      for (;;) {
        const value=await ask(prompt);
        if (!value || valid(value)) return value;
        console.error(reason);
      }
    };
    try {
      console.log('SQLite 専用。旧台帳は読み込みません。'+(isSafeCell(home)?' 保存先 '+home:''));
      const name=await askValid('製品名（空行で中止）> ',isProjectId,
        '製品名は文字・数字・_・- で始めてください。続きには空白とピリオドも使えます。末尾のピリオドと予約名は使えません。例 Atlas');
      if (!name) return;
      const model=await askValid('Worker モデル ID（空行で中止）> ',value=>value.length<=8192 && isModelId(value),
        'Worker モデル ID は半角英数字で始め、記号は ._:+@/- が使えます。空白や仮の値を避け、8192文字以内で入力してください。形式例 vendor/model');
      if (!model) return;
      if (await ask('この製品を新規登録しますか（yes）> ')!=='yes') return;
      if (!existsSync(home)) await main(['init']);
      let result;
      try { result=await main(['product',name,model]); }
      catch(error) {
        if (error.errcode!==1555) throw error; // SQLITE_CONSTRAINT_PRIMARYKEY
        console.error('製品「'+name+'」は登録済みです。targets で登録モデルと元 Git を確認してください。元 Git の追加は docs/workspace.md の register、Bot の設定は docs/bot.md を参照してください。');
        process.exitCode=1;
        return;
      }
      const template=join(distribution,'templates','sqlite','SOUL.md');
      const cli=join(distribution,'tools','workspace.mjs');
      console.log('\n製品を登録しました。');
      console.log('SQLite 版 SOUL ひな形',isSafeCell(template)?template:'配布フォルダ内の templates/sqlite/SOUL.md');
      if ([home,process.execPath,cli].every(value=>isAbsolute(value) && isSafeCell(value))) {
        console.log('製品専用 Bot の SOUL.md へひな形を統合し、設定欄の先頭4行を次の4行で置き換えてください。');
        console.log('- 担当製品 `$product` = `'+name+'`');
        console.log('- 保存先 = `'+home+'`');
        console.log('- Node.js `$node` = `'+process.execPath+'`');
        console.log('- 管理 CLI `$tool` = `'+cli+'`');
      } else {
        console.log('パスに貼り付けに適さない文字が含まれます。ひな形の設定欄は手動で記入してください。');
      }
      try {
        const repo=await ask('単体照会できる元 Git ルートの絶対パス（空行で終了）> ');
        if (!repo) return result;
        const executable=await ask('Orca 実行ファイルの絶対パス（Windows は orca.exe、空行で終了）> ');
        if (!executable) return result;
        if (await ask('Orca で元 Git を照会し、SQLite に登録しますか（yes、空行で終了）> ')!=='yes') return result;
        await main(['register',name,executable,repo]);
        console.log('元 Git を SQLite に登録しました。');
      } catch(error) {
        console.error(failure(error,'register'));
        console.error('製品は登録済みです。元 Git の登録に失敗しました。原因と targets の登録済み Git を確認し、未登録の Git は register コマンドだけを再実行してください。');
        process.exitCode=1;
      } finally {
        console.log('\n元 Git の追加は docs/workspace.md の register、製品専用 Bot の設定は docs/bot.md を参照してください。');
      }
      return result;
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
    const split=op==='register'?args.indexOf('--members'):-1;
    const direct=op==='repo'?[args[0]]:args.slice(1,split<0?undefined:split);
    const members=split<0?[]:args.slice(split+2);
    const paths=[...direct,...members].map((path,i)=>checkStage('元 Git のパス '+(i+1),()=>{
      const repo=localPath(path);
      requireInput(outside(home,repo) && outside(repo,home) && outside(distribution,repo) &&
        outside(repo,distribution) && lstatSync(join(repo,'.git')).isDirectory());
      return repo;
    }));
    requireInput(paths.length && new Set(paths).size===paths.length);
    if (op==='repo') args[0]=paths[0];
    if (op==='register') {
      let children,target;
      if (split>=0) {
        requireInput(split>0 && members.length);
        const folder=checkStage('共通ルートのパス',()=>localPath(args[split+1]));
        target=checkStage('共通ルートの照会',()=>identify(args[0],folder,true));
        children=checkStage('メンバー全体の照合',()=>folderChildren(args[0],folder,target,paths,null,direct.length));
      }
      for (const [i,repo] of paths.entries()) {
        const child=children?.[i];
        const wt=i<direct.length?checkStage('単体 Git の照会 '+(i+1),()=>identify(args[0],repo)):child;
        if (child && wt.repoId!==child.repoId) throw new CheckFailure('単体と子の照合 '+(i+1));
        imports.push(wt.address ? [repo,wt.repoId,wt.workspaceId??'未確認',wt.address.worktree]
          : [repo,wt.repoId,target.address.worktree,null,wt.path]);
      }
    }
  }
  let capture,preparation;
  if (op==='prepare') {
    const [exe,agent,effort,title,scope,criteria,root,...sources]=args;
    requireInput([title,scope,criteria].every(v=>v?.trim()));
    const location=await locate(path,product,exe,root,sources);
    const placement=placementOf(location);
    const diagnosis=diagnose(exe,agent,effort,location);
    const standby=agent==='codex' && (diagnosis.ready || (location.multi &&
      diagnosis.common==='resource_server_mismatch' && diagnosis.members.every(value=>value==='LISTED')));
    preparation={location,title,scope,criteria,snapshot:{...placement,agent,effort,diagnosis,standby}};
  }
  const checking=op==='check-worker';
  if (checking || op==='capture' || op==='accept') {
    const short=op==='accept' && args.length===7;
    const [key,version,exe,dispatch]=args;
    requireInput(short || args.length===(checking?5:op==='capture'?6:10));
    const validId=v=>typeof v==='string' && /^[a-z0-9][a-z0-9._:@+-]{0,255}$/i.test(v);
    requireInput(validId(dispatch));
    const saved=await retry(()=>{
      const db=open(path,true);
      try {
        db.exec('BEGIN');
        requireInput(db.prepare("SELECT 1 FROM tasks WHERE product=? AND id=? AND revision=? AND status!='completed'")
          .get(product,number(key),number(version)));
        return hasPlacements(db)?JSON.parse(db.prepare('SELECT snapshot FROM task_placements WHERE task=?').get(number(key))?.snapshot??'null'):null;
      } finally {db.close();}
    });
    if (checking) requireInput(saved?.standby && validId(args[4]));
    const repo=(short || checking)?saved?.root:localPath(args[5]);
    requireInput(repo && (!saved || saved.root===repo));
    const location=await locate(path,product,exe,repo,saved?.multi?saved.members.map(m=>m.source):[]);
    const wt=location.target;
    if (saved) {
      const current=placementOf(location);
      requireInput(current.selector===saved.selector && current.model===saved.model &&
        current.members.length===saved.members.length && current.members.every((m,i)=>{
          const old=saved.members[i];
          return m.repo===old.repo && m.selector===old.selector && m.checkout===old.checkout && m.branch===old.branch && (!checking || m.head===old.head);
        }));
    }
    const reply=query(exe,['orchestration','worker-show','--dispatch',dispatch,'--full']);
    if (saved) requireInput(dispatchTime(reply.dispatch)>=saved.preparedAt);
    const run=short?reply.dispatch?.runId:args[4];
    requireInput(validId(run));
    const data=extractWorker(reply,dispatch,run,wt.id);
    requireInput(data.requested===location.model);
    let message;
    if (op==='accept') {
      requireInput(!selectionWarning(data) && data.runtimeModel===data.requested && data.runtimeEffort===data.requestedEffort);
      if (saved) {
        const last=saved.checks?.at(-1);
        requireInput(saved.standby && last?.action==='proceed' && last.dispatch===dispatch && last.run===run &&
          last.task===data.task && modelDecision(data,saved)==='proceed');
      }
      const inbox=query(exe,['orchestration','inbox','--run',run,'--full']);
      message=saved?completionId(reply,inbox):args[6];
      if (!short) requireInput(message===args[6]);
      requireInput(message.trim());
      verifyCompletion(reply,inbox,message);
    }
    capture={data,location,message,saved,reply};
  }
  const reading=['list','show','pending','targets'].includes(op);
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
        if (op==='targets') {
          const rows=db.prepare(`SELECT path,selector FROM ${registrations(db)} WHERE product=? ORDER BY path`).all(product);
          return {...config,paths:rows.map(r=>r.path),folderOnly:rows.filter(r=>r.selector===null).map(r=>r.path)};
        }
        if (op==='list') return { ...config,repos:db.prepare(`SELECT * FROM ${registrations(db)} WHERE product=?`).all(product),
          tasks:db.prepare('SELECT * FROM tasks WHERE product=? ORDER BY updated DESC').all(product) };
        const task=db.prepare('SELECT * FROM tasks WHERE product=? AND id=?').get(product,number(args[0]));
        requireInput(task);
        const dispatches=db.prepare(historyQuery(hasContext(db),false)).all(task.id);
        const placement=hasPlacements(db)?JSON.parse(db.prepare('SELECT snapshot FROM task_placements WHERE task=?').get(task.id)?.snapshot??'null'):null;
        return {...task,model:config.model,placement,dispatches};
      }
      if (op==='backup') { requireInput(!product); return {backup:backup(db,true)}; }
      requireInput(product);
      backup(db,false);
      const needsFolderSources=imports.some(row=>row[3]===null);
      if (imports.length>1 || needsFolderSources || (capture && !checking && !hasContext(db)) || (preparation && !hasPlacements(db))) backup(db,true);
      db.exec('BEGIN IMMEDIATE');
      let result;
      if (preparation) {
        const {location,title,scope,criteria,snapshot}=preparation;
        confirmRegistration(db,product,location);
        db.exec(placementTable);
        requireInput(!db.prepare(`SELECT 1 FROM tasks t JOIN task_placements p ON t.id=p.task
          WHERE product=? AND title=? AND status!='completed' AND json_extract(snapshot,'$.root')=?`).get(product,title,snapshot.root));
        const {ready}=snapshot.diagnosis;
        const next=snapshot.standby?'待機専用。実行時の照合前に作業を渡さない':'起動を保留';
        const task=change(db,'task',product,[title,scope,criteria,next]);
        db.prepare("UPDATE tasks SET status='waiting' WHERE id=?").run(task.id);
        // Orca の dispatchedAt は秒精度。準備前の古い割当を取り込まない。
        snapshot.preparedAt=Math.floor(Date.now()/1000)*1000;
        db.prepare('INSERT INTO task_placements VALUES (?,?)').run(task.id,JSON.stringify(snapshot));
        result={...task,ready,standby:snapshot.standby,model:snapshot.model,diagnosis:snapshot.diagnosis,
          ...(snapshot.standby?{selector:snapshot.selector}:{})};
        if (!snapshot.standby) process.exitCode=1;
      } else if (checking) {
        const {data,location,reply}=capture;
        // COMMIT がロック待ちで再試行になっても、未確定の判断を引き継がない。
        const saved=structuredClone(capture.saved);
        confirmRegistration(db,product,location);
        const task=number(args[0]);
        requireInput(!db.prepare('SELECT 1 FROM dispatches WHERE task=? OR dispatch=?').get(task,data.dispatch));
        checkAssignment(db,task,data.dispatch,data.run,data.task);
        const action=checkLaunch(saved,data,reply);
        const next={
          proceed:'実行時照合済み。送信状況を確認し二重送信しない',
          stop:'設定不一致。対象の停止を確認するまで再作成禁止',
          replace:'停止確認済み。許可枠内で一度だけ再作成可能',
          hold:'確認待ち。作業を渡さず人に報告'
        }[action];
        result=change(db,'progress',product,[args[0],args[1],action==='proceed'?'active':'waiting',next]);
        db.prepare('UPDATE task_placements SET snapshot=? WHERE task=?').run(JSON.stringify(saved),task);
        result={...result,action,attempt:saved.checks.length};
      } else if (capture) {
        const {data:d,location,message}=capture;
        confirmRegistration(db,product,location);
        const target=location.target;
        db.exec(contextTable);
        result=change(db,'dispatch',product,[args[0],args[1],d.dispatch,d.run,d.task,d.worker,d.effective]);
        db.prepare('INSERT INTO dispatch_context VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(d.dispatch,target.id,
          target.address.worktree,target.path,d.agent,d.effectiveAgent,d.requestedEffort,d.effectiveEffort,d.runtimeModel,d.runtimeEffort,d.state);
        if (op==='accept') {
          const [report,conclusion,evidence]=args.slice(-3);
          result=change(db,'receipt',product,[args[0],String(result.revision),d.dispatch,message,report,conclusion,evidence]);
          result=change(db,'complete',product,[args[0],String(result.revision),conclusion,evidence]);
        } else if (selectionWarning(d)) {
          db.prepare("UPDATE tasks SET status='waiting' WHERE id=?").run(result.id);
          result.status='waiting';
        }
      } else if (imports.length) {
        if (needsFolderSources) db.exec(folderSources);
        const existing=db.prepare(`SELECT 1 FROM ${registrations(db)} WHERE product=? AND path=?`);
        result=imports.map(row=>checkStage('SQLite 登録・重複確認',()=>{
          const [source,repo,folder,selector,checkout]=row;
          requireInput(!existing.get(product,source));
          if (selector!==null) return change(db,'register',product,row);
          db.prepare('INSERT INTO folder_sources VALUES (?,?,?,?,?)').run(product,source,folder,checkout,repo);
          return {product,folderOnly:true};
        }));
      } else {
        if (op==='repo') requireInput(!db.prepare(`SELECT 1 FROM ${registrations(db)} WHERE product=? AND path=?`).get(product,args[0]));
        result=change(db,op,product,args);
      }
      db.exec('COMMIT');
      return result;
    } finally { db.close(); }
  });
}
function failure(error,op) {
  if (error instanceof CheckFailure) return '照合中止（'+error.message+'）。'+
    (op==='register'?'単体照会できない Git は --members の指定を確認してください。':'起動せず対象を確認してください。');
  if (error.message==='OWC_PRODUCT') return '担当製品と操作を確認してください。Git 名ではなく OWC_PRODUCT の製品名を使ってください。';
  if (error.message.startsWith('別の更新または初期化')) return error.message;
  if (!operations.includes(op)) return '操作名を確認してください。使用可能な操作は '+operations.join(', ')+' です。';
  if (Number(process.versions.node.split('.')[0])<26) return 'Node.js 26 以上が必要です。';
  if (['EACCES','EPERM','EROFS','ERR_ACCESS_DENIED'].includes(error.code) || (error.errcode & 255)===8)
    return 'アクセスが拒否されたか、読み取り専用です。保存先と操作権限を確認し、更新前に対象の状態を再照合してください。';
  if ((error.errcode & 255)===5) return 'DB が使用中です。状態を再確認してください。';
  if (op==='check-worker') return '起動照合を中止しました。作業送信・停止・再作成を行わず、対象と版を再確認してください。';
  if (op==='accept') return '一括受入を中止しました。show で版と保存状態を確認し、対象・起動記録・完了通知・未報告の割当を照合してください。';
  if (op==='register') return '一括登録を中止しました。単体 Git の直接照会と重複を確認してください。メンバー専用 Git は --members 共通ルート 元のGit ... で指定し、単体分と合わせて全構成を照合してください。';
  if (op==='prepare') return '準備を中止しました。pending で重複を確認し、単体 Git なら末尾は登録パス 1 個だけ、既存 Task Folder なら共通ルートと対象の元 Git を指定してください。';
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
