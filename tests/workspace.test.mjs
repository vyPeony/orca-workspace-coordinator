import test from 'node:test';
import { selectionWarning, contextTable, placementTable } from '../dist/worker-record.mjs';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync,spawn,execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync,rmSync,readdirSync,realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

function fixture(t) {
  const root=mkdtempSync(join(realpathSync.native(tmpdir()),'架空 DB-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const home=join(root,'Private');
  const env={...process.env,OWC_HOME:home,TEMP:root,TMP:root,TMPDIR:root};
  const tool=fileURLToPath(new URL('../tools/workspace.mjs',import.meta.url));
  const exec=(...args)=>spawnSync(process.execPath,[tool,...args],{env,input:'Atlas\nvendor/model\nyes\n',encoding:'utf8',timeout:15000});
  const ok=(...args)=>{
    const result=exec(...args);
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  };
  const reject=(...args)=>assert.equal(exec(...args).status,1);
  ok('init');
  ok('product','Atlas','vendor/model');
  ok('task','Atlas','<em>検索</em>','Client','動作確認','確認');
  return {ok,reject,tool,env,home,root,exec};
}

test('初期化と製品境界、古い版、未報告の完了、二重報告を検査する',t=>{
  const {ok,reject,home}=fixture(t);
  reject('init');
  ok('product','Beacon','vendor/model');
  assert.deepEqual(ok('list','Beacon').tasks,[]);
  reject('show','Beacon','1');
  reject('complete','Beacon','1','1','済','確認');
  ok('dispatch','Atlas','1','1','d','r','t','w','vendor/model');
  reject('complete','Atlas','1','2','済','確認');
  reject('progress','Atlas','1','1','waiting','手戻り');
  ok('receipt','Atlas','1','2','d','m','成果','確認','根拠');
  reject('receipt','Atlas','1','3','d','m','成果','確認','根拠');
  ok('complete','Atlas','1','3','済','確認');
  reject('progress','Atlas','1','4','active','再開');
  assert.equal(ok('show','Atlas','1').dispatches.length,1);
  assert.equal(readdirSync(join(home,'Backups')).length,1);
});

function savedCheck(home,action,placement={standby:true,checks:[]}) {
  const db=new DatabaseSync(join(home,'workspace.db'));
  try {
    db.exec(placementTable);
    const snapshot=action?{...placement,checks:[{dispatch:'d',run:'r',task:'t',action}]}:placement;
    db.prepare('INSERT INTO task_placements VALUES (?,?)').run(1,JSON.stringify(snapshot));
  } finally {db.close();}
}

test('照合なし・stop・replace・hold では報告の有無にかかわらず個別完了を拒否する',t=>{
  for (const action of [undefined,'stop','replace','hold']) {
    const {ok,reject,home}=fixture(t);
    savedCheck(home,action);
    const rejectCompletion=()=>{
      const before=ok('show','Atlas','1');
      reject('complete','Atlas','1',String(before.revision),'済','根拠');
      assert.deepEqual(ok('show','Atlas','1'),before,action??'照合なし');
    };
    rejectCompletion();
    ok('dispatch','Atlas','1','1','d','r','t','w','vendor/model');
    rejectCompletion();
    ok('receipt','Atlas','1','2','d','m','報告','受入','根拠');
    rejectCompletion();
  }
});

test('待機導入前の standby がない案件は報告後に個別完了できる',t=>{
  const {ok,home,root}=fixture(t);
  const placement={root:join(root,'Client')};
  savedCheck(home,undefined,placement);
  ok('dispatch','Atlas','1','1','d','r','t','w','vendor/model');
  ok('receipt','Atlas','1','2','d','m','報告','受入','根拠');
  assert.deepEqual(ok('complete','Atlas','1','3','済','根拠'),{id:1,revision:4,status:'completed'});
  assert.deepEqual(ok('show','Atlas','1').placement,placement);
});

test('復元後も起動照合だけで完了にせず、同じ割当の報告を個別に記録できる',t=>{
  const {ok,reject,env,home,root}=fixture(t);
  savedCheck(home,'proceed');
  const restored=join(root,'Resume');
  ok('restore',ok('backup').backup,restored);
  env.OWC_HOME=restored;
  const before=ok('show','Atlas','1');
  reject('complete','Atlas','1','1','済','照合のみ');
  assert.deepEqual(ok('show','Atlas','1'),before);
  for (const ids of [['d','other','t'],['d','r','other']])
    reject('dispatch','Atlas','1','1',...ids,'w','vendor/model');
  ok('dispatch','Atlas','1','1','d','r','t','w','vendor/model');
  reject('complete','Atlas','1','2','済','未報告');
  ok('receipt','Atlas','1','2','d','m','報告','受入','根拠');
  assert.equal(ok('complete','Atlas','1','3','済','根拠').status,'completed');
});

test('照合履歴の割当を別件や別製品へ取り込まない',t=>{
  const {ok,reject,home}=fixture(t);
  savedCheck(home,'proceed');
  ok('product','Beacon','vendor/model');
  for (const product of ['Atlas','Beacon']) {
    const {id}=ok('task',product,'別件','範囲','条件','次');
    reject('dispatch',product,String(id),'1','d','r','t','w','vendor/model');
    assert.deepEqual(ok('show',product,String(id)).dispatches,[]);
  }
});

test('別プロセスのロック解放後に再試行して1件だけ保存する',async t=>{
  const {home,tool,env,ok}=fixture(t);
  const db=new DatabaseSync(join(home,'workspace.db'));
  db.exec('BEGIN IMMEDIATE');
  const child=spawn(process.execPath,[tool,'task','Atlas','追加','対象','条件','次'],{env,timeout:10000});
  const exited=once(child,'exit');
  try {
    await delay(400);
    assert.equal(child.exitCode,null);
  } finally {db.close();}
  assert.equal((await exited)[0],0);
  assert.equal(ok('list','Atlas').tasks.length,2);
});

test('ブラウザ専用の読取 API は認証、更新検知、絞り込みを行う',async t=>{
  const {tool,env,ok}=fixture(t);
  const viewer=spawn(process.execPath,[tool,'dashboard'],{env,timeout:15000});
  try {
    const url=new URL((await once(viewer.stdout,'data'))[0].toString().trim());
    assert.equal(url.hostname,'127.0.0.1');
    const page=await (await fetch(url)).text();
    assert.ok(!page.includes(url.hash.slice(1)));
    const headers={Authorization:'Bearer '+url.hash.slice(1)};
    const api=url.origin+'/data?';
    assert.equal((await fetch(api)).status,403);
    assert.equal((await fetch(api,{headers:{...headers,Origin:'https://example.invalid'}})).status,403);
    assert.equal((await fetch(api,{headers,method:'POST'})).status,403);
    const first=await (await fetch(api,{headers})).json();
    assert.equal(first.total,1);
    ok('task','Atlas','追加','Server','受入基準','ログを照合');
    const search=async q=>(await fetch(api+new URLSearchParams({q}),{headers})).json();
    for (const term of ['ログを照合','受入基準','server']) {
      const found=await search(term);
      assert.deepEqual(found.tasks.map(t=>t.title),['追加']);
      assert.deepEqual(found.counts,[{status:'active',n:1}]);
    }
    assert.deepEqual((await search('該当なし')).counts,[]);
    const version=api+'version='+(await search('')).version;
    assert.equal((await fetch(version,{headers})).status,204);
    ok('complete','Atlas','1','1','完了','確認');
    assert.equal((await (await fetch(version,{headers})).json()).tasks.find(t=>t.id===1).status,'completed');
    assert.equal((await (await fetch(api+'status=active&q=client',{headers})).json()).total,0);
  } finally { viewer.kill(); await once(viewer,'exit'); }
});

test('閲覧 API は全製品の概要と未完了の要確認理由を返す',async t=>{
  const {tool,env,home,ok}=fixture(t);
  const newTask=(product,title)=>String(ok('task',product,title,'対象','条件','次').id);
  ok('product','Beacon','vendor/model');
  ok('product','Comet','vendor/model');
  const waiting=newTask('Atlas','確認待ち');
  const mismatch=newTask('Atlas','モデル差異');
  const stale=newTask('Atlas','更新なし');
  const received=newTask('Atlas','報告あり');
  const completed=newTask('Atlas','完了済み');
  const other=newTask('Beacon','別製品の確認待ち');
  ok('progress','Atlas',waiting,'1','waiting','要確認');
  ok('progress','Beacon',other,'1','waiting','要確認');
  ok('dispatch','Atlas',mismatch,'1','mismatch','r','t','w','vendor/other');
  ok('progress','Atlas',mismatch,'2','active','作業を継続');

  for (const [id,model] of [['1','vendor/other'],[received,'vendor/model'],[completed,'vendor/other']]) {
    ok('dispatch','Atlas',id,'1','d'+id,'r','t','w',model);
    ok('receipt','Atlas',id,'2','d'+id,'m'+id,'報告','受入','根拠');
  }
  ok('dispatch','Atlas','1','3','retry','r','t','w','vendor/other');
  ok('progress','Atlas',received,'3','active','作業を継続');
  ok('complete','Atlas',completed,'3','完了','確認');

  const db=new DatabaseSync(join(home,'workspace.db'));
  try {
    const now=Date.now();
    const daysAgo=days=>new Date(now-days*24*60*60*1000).toISOString();
    db.prepare('UPDATE tasks SET updated=? WHERE id IN (?,?,?)').run(daysAgo(7),1,Number(stale),Number(completed));
    const add=db.prepare('INSERT INTO tasks(product,title,scope,criteria,next,updated) VALUES (?,?,?,?,?,?)');
    for (let i=1;i<=31;i++) add.run('Atlas','追加 '+i,'対象','条件','次',daysAgo(6));
  } finally {db.close();}

  const viewer=spawn(process.execPath,[tool,'dashboard'],{env,timeout:15000});
  try {
    const url=new URL((await once(viewer.stdout,'data'))[0].toString().trim());
    const headers={Authorization:'Bearer '+url.hash.slice(1)};
    const data=async params=>{
      const response=await fetch(url.origin+'/data?'+new URLSearchParams(params),{headers});
      assert.equal(response.status,200);
      return response.json();
    };
    const overview=await data({view:'overview'});
    assert.deepEqual(overview.summary.toSorted((a,b)=>a.product.localeCompare(b.product)),[
      {product:'Atlas',active:34,waiting:2,completed:1,attention:5},
      {product:'Beacon',active:0,waiting:1,completed:0,attention:1},
      {product:'Comet',active:0,waiting:0,completed:0,attention:0}
    ]);
    const pending=await data({status:'pending'});
    const rest=await data({status:'pending',offset:'30'});
    assert.equal(pending.total,37);
    assert.equal(pending.tasks.length,30);
    assert.equal(rest.tasks.length,7);
    assert.ok([...pending.tasks,...rest.tasks].every(task=>['active','waiting'].includes(task.status)));

    const attention=await data({view:'attention'});
    assert.equal(attention.total,6);
    assert.deepEqual(attention.tasks.map(task=>task.id).sort((a,b)=>a-b),[1,waiting,mismatch,stale,received,other].map(Number));
    const reasons=new Map(attention.tasks.map(task=>[String(task.id),task.reasons]));
    const individual=[waiting,mismatch,stale,received].map(id=>{
      const [reason]=reasons.get(id);
      assert.deepEqual(reasons.get(id),[reason]);
      assert.equal(typeof reason,'string');
      assert.ok(reason.length);
      return reason;
    });
    assert.equal(new Set(individual).size,4);
    assert.deepEqual(reasons.get('1').toSorted(),individual.toSorted());
    assert.deepEqual(reasons.get(other),reasons.get(waiting));
    const atlas=await data({view:'attention',product:'Atlas'});
    assert.equal(atlas.total,5);
    assert.ok(atlas.tasks.every(task=>task.product==='Atlas'));
    const done=await data({view:'completed'});
    assert.equal(done.total,1);
    assert.deepEqual(done.tasks.map(({id,status})=>[id,status]),[[Number(completed),'completed']]);
  } finally {viewer.kill(); await once(viewer,'exit');}
});

test('対話設定と一括試験は別の領域で動き、試験は復元まで確認する',t=>{
  const {root,env,tool}=fixture(t);
  const home=join(root,'Other');
  const setup=spawnSync(process.execPath,[tool,'setup'],{env:{...env,OWC_HOME:home},
    input:'Atlas/Client\nAtlas\ndefault\nvendor/model\nyes\n',encoding:'utf8',timeout:15000});
  assert.equal(setup.status,0,setup.stderr);
  assert.match(setup.stderr,/製品名.*例 Atlas/);
  assert.match(setup.stderr,/Worker モデル ID.*形式例 vendor\/model/);
  assert.equal(setup.stdout.match(/製品名（空行で中止）/g).length,2);
  assert.equal(setup.stdout.match(/Worker モデル ID（空行で中止）/g).length,2);
  const template=fileURLToPath(new URL('../templates/sqlite/SOUL.md',import.meta.url));
  assert.ok(setup.stdout.includes(realpathSync.native(template)));
  assert.deepEqual(setup.stdout.split('\n').filter(line=>line.startsWith('- ')),[
    '- 担当製品 `$product` = `Atlas`',
    '- 保存先 = `'+home+'`',
    '- Node.js `$node` = `'+process.execPath+'`',
    '- 管理 CLI `$tool` = `'+realpathSync.native(tool)+'`'
  ]);
  assert.match(setup.stdout,/docs\/workspace\.md の register.*docs\/bot\.md/);
  assert.match(setup.stdout,/\{"product":"Atlas"\}\s*$/);
  const trial=spawnSync(process.execPath,[join(tool,'..','workspace-trial.mjs')],{env,encoding:'utf8',timeout:30000});
  assert.equal(trial.status,0,trial.stderr);
  assert.match(trial.stdout,/復元に合格/);
});

test('対話設定の空行・EOF・確認の拒否と重複時の案内を検査する',async t=>{
  const {root,env,tool,ok}=fixture(t);
  const {existsSync}=await import('node:fs');
  const home=join(root,'Other');
  const setup=(input,env)=>spawnSync(process.execPath,[tool,'setup'],{env,input,encoding:'utf8',timeout:15000});
  for (const input of ['', 'Atlas/Client\n\n', 'Beacon\n', 'Beacon\ndefault\n\n',
    'Beacon\nvendor/model\n', 'Beacon\nvendor/model\nno\n']) {
    const result=setup(input,{...env,OWC_HOME:home});
    assert.equal(result.status,0,result.stderr);
    assert.doesNotMatch(result.stdout,/製品を登録しました|\{"product":/);
    assert.equal(existsSync(home),false);
  }
  const duplicate=setup('Atlas\nvendor/other\nyes\n',env);
  assert.equal(duplicate.status,1,duplicate.stderr);
  assert.match(duplicate.stderr,/登録済み.*targets.*register/);
  assert.doesNotMatch(duplicate.stdout,/SOUL|元 Git ルート|\{"product":/);
  assert.equal(ok('targets','Atlas').model,'vendor/model');
});

test('対話設定で制御文字を含むパスを貼り付け用に出さない',{skip:process.platform==='win32'},t=>{
  const {root,env,tool}=fixture(t);
  const home=join(root,'Private\n\u001b[2J');
  const setup=spawnSync(process.execPath,[tool,'setup'],{env:{...env,OWC_HOME:home},
    input:'Beacon\nvendor/model\nyes\n',encoding:'utf8',timeout:15000});
  assert.equal(setup.status,0,setup.stderr);
  assert.match(setup.stdout,/設定欄は手動で記入/);
  assert.doesNotMatch(setup.stdout,/\u001b|^- /m);
  assert.match(setup.stdout,/\{"product":"Beacon"\}\s*$/);
});

test('対話設定は明示確認した場合だけ元 Git を登録し、照会失敗後は register で再開できる',
  {skip:process.platform==='win32'},async t=>{
    const {root,env,tool,ok}=fixture(t);
    const {existsSync,mkdirSync,readFileSync,writeFileSync}=await import('node:fs');
    const repo=join(root,'Client App'), orca=join(root,'orca'), calls=join(root,'calls');
    const selector='identity:wt2:local:client';
    mkdirSync(join(repo,'.git'),{recursive:true});
    writeFileSync(orca,`#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(calls)},JSON.stringify(process.argv.slice(2))+'\\n');
if (process.env.OWC_TEST_QUERY_FAILURE) {
  console.log(JSON.stringify({ok:false}));
  process.exit(1);
}
const worktree={repoId:'client',path:${JSON.stringify(repo)},isArchived:false,isBare:false,
  address:{environment:'local',worktree:${JSON.stringify(selector)}}};
console.log(JSON.stringify({ok:true,result:{worktree}}));`,{mode:0o700});

    const setup=(product,answers,queryFailure='')=>{
      const result=spawnSync(process.execPath,[tool,'setup'],{
        env:{...env,OWC_TEST_QUERY_FAILURE:queryFailure},
        input:[product,'vendor/model','yes',...answers,''].join('\n'),encoding:'utf8',timeout:15000
      });
      assert.ifError(result.error);
      assert.ok(result.stdout.trimEnd().endsWith(JSON.stringify({product})),result.stdout);
      return result;
    };
    for (const [product,answers] of [
      ['Beacon',['']], ['Comet',[repo,'']], ['Delta',[repo,orca,'no']],
      ['Echo',[repo,orca]], ['Foxtrot',[repo,orca,'']]
    ]) {
      const cancelled=setup(product,answers);
      assert.equal(cancelled.status,0,cancelled.stderr);
      assert.match(cancelled.stdout,/docs\/workspace\.md の register.*docs\/bot\.md/);
      assert.deepEqual(ok('targets',product),{product,model:'vendor/model',paths:[],folderOnly:[]});
    }
    assert.equal(existsSync(calls),false);

    const success=setup('Gemini',[repo,orca,'yes']);
    assert.equal(success.status,0,success.stderr);
    assert.deepEqual(ok('targets','Gemini').paths,[repo]);
    const lookups=['path:'+repo,selector].map(address=>['worktree','show','--worktree',address,'--environment','local','--json']);
    const queries=()=>readFileSync(calls,'utf8').trimEnd().split('\n').map(line=>JSON.parse(line));
    assert.deepEqual(queries(),lookups);

    const failed=setup('Horizon',[repo,orca,'yes'],'1');
    assert.equal(failed.status,1,failed.stderr);
    assert.match(failed.stderr,/単体 Git の照会/);
    assert.match(failed.stderr,/製品は登録済み.*register コマンドだけを再実行/);
    assert.match(failed.stdout,/^- 担当製品 `\$product` = `Horizon`$/m);
    assert.deepEqual(ok('targets','Horizon'),{product:'Horizon',model:'vendor/model',paths:[],folderOnly:[]});
    assert.deepEqual(queries(),[...lookups,lookups[0]]);
    ok('register','Horizon',orca,repo);
    assert.deepEqual(ok('targets','Horizon').paths,[repo]);
  });

test('Orca の限定照会で 2 件を一括登録し、重複時は先行した追加も戻す',{skip:process.platform==='win32'},async t=>{
  const {root,ok,reject}=fixture(t);
  const {mkdirSync,writeFileSync}=await import('node:fs');
  const orca=join(root,'orca');
  const paths=['Client','Server','Common'].map(name=>join(root,name));
  for(const path of paths) mkdirSync(join(path,'.git'),{recursive:true});
  writeFileSync(orca,`#!/usr/bin/env node
const paths=${JSON.stringify(paths)};
const sel=process.argv[5];
const i=sel.startsWith('path:')?paths.indexOf(sel.slice(5)):Number(sel.split(':').at(-1));
console.log(JSON.stringify({ok:true,result:{worktree:{repoId:'repo-'+i,path:paths[i],isArchived:false,isBare:false,
  address:{environment:'local',worktree:'identity:wt2:local:'+i}}}}));`,{mode:0o700});
  ok('register','Atlas',orca,...paths.slice(0,2));
  reject('register','Atlas',orca,paths[2],paths[0]);
  assert.equal(ok('list','Atlas').repos.length,2);
});

test('セレクター再照会が曖昧なら名前で再試行せず登録を中止する',{skip:process.platform==='win32'},async t=>{
  const {root,ok,reject}=fixture(t);
  const {mkdirSync,writeFileSync,readFileSync}=await import('node:fs');
  const orca=join(root,'orca'), repo=join(root,'Client'), calls=join(root,'calls');
  mkdirSync(join(repo,'.git'),{recursive:true});
  const selector='identity:wt2:local:client';
  writeFileSync(orca,`#!/usr/bin/env node
const repo=${JSON.stringify(repo)}, selector=${JSON.stringify(selector)};
require('node:fs').appendFileSync(${JSON.stringify(calls)},JSON.stringify(process.argv.slice(2))+'\\n');
const worktree={repoId:'client',path:repo,isArchived:false,isBare:false,address:{environment:'local',worktree:selector}};
console.log(JSON.stringify(process.argv[5]==='path:'+repo ? {ok:true,result:{worktree}} :
  {ok:false,error:{code:'selector_ambiguous'}}));`,{mode:0o700});
  reject('register','Atlas',orca,repo);
  assert.deepEqual(ok('list','Atlas').repos,[]);
  assert.deepEqual(readFileSync(calls,'utf8').trim().split('\n').map(line=>JSON.parse(line)),
    ['path:'+repo,selector].map(value=>['worktree','show','--worktree',value,'--environment','local','--json']));
});

test('登録先と Run を照合し、起動記録から必要な項目だけを保存・復元する',{skip:process.platform==='win32'},async t=>{
  const {root,ok,reject,env}=fixture(t);
  const {mkdirSync,writeFileSync,existsSync}=await import('node:fs');
  const orca=join(root,'orca'), repo=join(root,'Client'), marker=join(root,'called');
  mkdirSync(join(repo,'.git'),{recursive:true});
  writeFileSync(orca,`#!/usr/bin/env node
const args=process.argv.slice(2);
require('node:fs').writeFileSync(${JSON.stringify(marker)},'');
const [group,cmd,flag,key,...rest]=args;
const worktree={id:'wt',hostId:'local',repoId:'client',path:${JSON.stringify(repo)},isArchived:false,isBare:false,
  address:{environment:'local',worktree:'identity:wt2:local:client'}};
const requested={agent:'codex',model:'vendor/model',effort:'low'};
const effective={...requested,effort:'high'};
const worker={dispatchId:key,worktreeId:key==='foreign'?'other':'wt',state:'succeeded',agentTerminalHandle:'private',
  lastReport:'sensitive',startOptions:{launch:{requested,effective},runtime:{source:'admitted',model:'other',effort:'high'}}};
const dispatch={id:key,runId:'run',taskId:'task'};
if(group==='orchestration' && (cmd!=='worker-show'||flag!=='--dispatch'||rest.join(' ')!=='--full --environment local --json')) process.exit(1);
console.log(JSON.stringify({ok:true,result:group==='worktree'?{worktree}:{dispatch,worker}}));`,{mode:0o700});
  const capture=(id='d',run='run',rev='1')=>['capture','Atlas','1',rev,orca,id,run,repo];
  reject(...capture());
  assert.equal(existsSync(marker),false);
  ok('register','Atlas',orca,repo);
  reject(...capture('foreign'));
  reject(...capture('d','wrong'));
  reject(...capture('d','run','2'));
  assert.deepEqual(ok('show','Atlas','1').dispatches,[]);
  assert.deepEqual(ok(...capture()),{id:1,revision:2,status:'waiting'});
  reject(...capture('d','run','2'));
  reject('complete','Atlas','1','2','済','根拠');
  const task=ok('show','Atlas','1');
  assert.equal(task.revision,2);
  assert.equal(task.dispatches.length,1);
  assert.doesNotMatch(JSON.stringify(task),/sensitive|private/);
  const [d]=task.dispatches;
  assert.deepEqual([d.requestedEffort,d.effectiveEffort,d.runtimeModel,d.worktree,d.observedState],['low','high','other','wt','succeeded']);
  ok('receipt','Atlas','1','2','d','m','試験結果','差異を確認','記録');
  ok('complete','Atlas','1','3','済','根拠');
  const restored=join(root,'Restored');
  ok('restore',ok('backup').backup,restored);
  env.OWC_HOME=restored;
  assert.deepEqual(ok('show','Atlas','1').dispatches[0].runtimeModel,'other');
});

test('再開候補は担当製品の未完了の要約だけを返し、本文は show に限定する',t=>{
  const {ok,reject}=fixture(t);
  ok('product','Beacon','vendor/model');
  ok('task','Beacon','非対象','非対象','非対象','非対象');
  ok('task','Atlas','終了','対象','条件','次');
  ok('complete','Atlas','3','1','完了','確認済み');
  ok('task','Atlas','確認案件','対象','条件','次');
  ok('progress','Atlas','4','1','waiting','復元後に再照合');
  reject('pending');
  reject('pending','Unknown');
  reject('pending','Atlas','Beacon');
  const pending=ok('pending','Atlas');
  assert.equal(pending.product,'Atlas');
  assert.deepEqual(pending.tasks.map(({id,status,revision})=>[id,status,revision]),[[4,'waiting',2],[1,'active',1]]);
  for (const row of pending.tasks) assert.deepEqual(Object.keys(row).sort(),['id','revision','status','title','updated']);
  assert.equal(ok('show','Atlas','4').next,'復元後に再照合');
  assert.equal(ok('show','Atlas','3').result,'完了');
  reject('show','Atlas','2');
});

test('要求・起動記録・実行時の差異と欠落を区別する',()=>{
  const selection={agent:'codex',effectiveAgent:'codex',requested:'vendor/model',effective:'vendor/model',
    requestedEffort:'low',effectiveEffort:'low'};
  assert.equal(selectionWarning(selection),null);
  assert.equal(selectionWarning({requested:'manual',effective:'manual'}),null);
  for (const key of ['effective','effectiveAgent','effectiveEffort','runtimeModel','runtimeEffort'])
    assert.match(selectionWarning({...selection,[key]:'different'}),/異なります/);
  for (const key of ['effectiveAgent','requestedEffort','effectiveEffort'])
    assert.match(selectionWarning({...selection,[key]:null}),/欠けて/);
  assert.match(selectionWarning({...selection,effective:'未確認'}),/欠けて/);
});

test('画面を開いたまま初回取り込み後の強度と差異を取得し、別製品と再照会情報は返さない',async t=>{
  const {tool,env,home,ok}=fixture(t);
  ok('product','Beacon','vendor/model');
  ok('task','Beacon','非対象の履歴','対象','条件','次');
  ok('dispatch','Atlas','1','1','d','r','t','未確認','vendor/model');
  const viewer=spawn(process.execPath,[tool,'dashboard'],{env,timeout:15000});
  try {
    const url=new URL((await once(viewer.stdout,'data'))[0].toString().trim());
    const headers={Authorization:'Bearer '+url.hash.slice(1)};
    const api=url.origin+'/data?product=Atlas';
    const first=await (await fetch(api,{headers})).json();
    assert.equal(first.tasks[0].history[0].warning,null);
    const db=new DatabaseSync(join(home,'workspace.db'));
    try {
      db.exec(contextTable);
      db.prepare('INSERT INTO dispatch_context VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
        'd','wt','selector','Client','codex','codex','low','low','vendor/model','high','succeeded');
    } finally {db.close();}
    const after=await (await fetch(api+'&version='+first.version,{headers})).json();
    assert.equal(after.tasks.length,1);
    const [row]=after.tasks[0].history;
    assert.equal(row.runtimeEffort,'high');
    assert.equal(row.requestedEffort,'low');
    assert.equal(row.observedState,'succeeded');
    assert.match(row.warning,/異なります/);
    assert.ok(!('selector' in row) && !('worktree' in row));
    assert.ok(!JSON.stringify(after.tasks).includes('非対象の履歴'));
  } finally {viewer.kill(); await once(viewer,'exit');}
});

test('共通ルートの照会失敗を子の候補で補わず、未登録・対象外メンバーでは通信しない',
  {skip:process.platform==='win32'},async t=>{
  const {root,ok,exec,reject,env}=fixture(t);
  const {mkdirSync,writeFileSync,existsSync,readFileSync}=await import('node:fs');
  const exe=join(root,'orca'), calls=join(root,'catalog-calls'), folder=join(root,'Work');
  const sources=['Client','Server'].map(name=>join(root,name));
  const children=['Client','Server'].map(name=>join(folder,name));
  for(const repo of sources) mkdirSync(join(repo,'.git'),{recursive:true});
  for(const child of children) mkdirSync(child,{recursive:true});
  writeFileSync(exe,`#!/usr/bin/env node
const [group,cmd,flag,selector,...rest]=process.argv.slice(2);
const sources=${JSON.stringify(sources)}, children=${JSON.stringify(children)}, folder=${JSON.stringify(folder)};
const addresses=['identity:wt2:local:a','identity:wt2:local:b','identity:wt2:local:c','identity:wt2:local:d','id:folder'];
const paths=[...sources,...children,folder];
if(process.env.USE_ID)addresses[0]='id:repo0::'+sources[0];
const i=selector.startsWith('path:')?paths.indexOf(selector.slice(5)):addresses.indexOf(selector);
function out(value){console.log(JSON.stringify(value))}
if(process.env.WINDOWS_CASE && i===3 && !process.env.RESOLVED){
  out({ok:false,error:{code:process.env.CHILD_ERROR||'selector_not_found'}});process.exitCode=1;
}else if(process.env.MEMBER_ONLY && i===1){
  out({ok:false,error:{code:'selector_not_found'}});process.exitCode=1;
}else if(group==='worktree' && cmd==='show' && flag==='--worktree' && i>=0){
  const wt={branch:process.env.BRANCH||'refs/heads/trial',head:'a'.repeat(40),id:i===4?'folder':'w'+i,repoId:'repo'+i%2,path:paths[i],hostId:'local',isBare:false,isArchived:false,
    address:{environment:'local',worktree:addresses[i]}};
  if(i===0 && process.env.USE_ID)wt.id=process.env.BAD_ID?'other':'repo0::'+sources[0];
  if(i===4){
    wt.taskFolderRoot=folder;
    wt.taskFolderMembers=sources.map((sourcePath,j)=>({kind:'git',repoId:'repo'+j,sourcePath,checkoutPath:children[j]}));
    if(process.env.CLIENT_ONLY)wt.taskFolderMembers.length=1;
    if(process.env.WINDOWS_CASE) {
      for(const m of wt.taskFolderMembers) delete m.repoId;
      if(process.env.BAD_DIR)wt.taskFolderMembers[1].gitdirPath=folder;
    }
    if(process.env.WRONG_MEMBER)wt.taskFolderMembers[1].repoId='other';
    if(selector==='id:folder'){
      if(process.env.SWAP)wt.taskFolderMembers.reverse();
      if(process.env.CHANGED)wt.taskFolderMembers[0].checkoutPath=children[1];
    }
    if(process.env.EXTRA)wt.taskFolderMembers.push({kind:'git',sourcePath:folder});
  }
  out({ok:true,result:{worktree:wt}});
}else if(group==='orchestration' && cmd==='worker-show' && process.env.WORKER_SHOW_UNAVAILABLE){
  out({ok:false,error:{code:'runtime_unavailable'}});process.exitCode=1;
}else if(group==='orchestration' && cmd==='worker-show'){
  const requested={agent:'codex',model:'vendor/model',effort:'low'};
  const dispatch={id:selector,runId:'run',taskId:'task',assigneeHandle:'sender',failureCount:0,
    status:'completed',dispatchedAt:process.env.START||new Date().toISOString()};
  const worker={dispatchId:selector,worktreeId:'folder',state:'succeeded',stage:'settled',
    agentTerminalHandle:'sender',startOptions:{launch:{requested,effective:requested}}};
  const mode=process.env.CHECK;
  const terminalResource={ownershipState:mode==='external'?'external':'owned',ownerDispatchId:selector,
    originDispatchId:selector,terminalHandle:'sender',worktreeId:'folder',releaseState:'not_requested'};
  dispatch.retryOfDispatchId=({d:'first',b:'a',c:'b'})[selector]??null;
  worker.startOptions.runtime={source:mode==='unknown'?'configured':'admitted',model:mode==='wrong'?'other':'vendor/model',effort:'low'};
  if(mode==='effort'||mode==='changed')worker.startOptions.runtime.effort='high';
  if(mode==='missing'||mode==='incomplete')delete worker.startOptions.runtime.effort;
  if(mode==='effective')worker.startOptions.launch.effective={...requested,model:'other'};
  if(mode==='reused')worker.startOptions.terminal='sender';
  if(mode==='other_task')dispatch.taskId='other';
  if(mode && !['complete','changed','incomplete'].includes(mode)){
    worker.state='ready';dispatch.status='dispatched';
    if(mode==='stop_unknown'){
      worker.state='stopping';worker.stage='stop_requested';
    }else if(['stopped','releasing','foreign'].includes(mode)){
      terminalResource.ownershipState=terminalResource.releaseState='released';
      if(mode==='releasing')terminalResource.releaseState='requested';
      if(mode==='foreign')terminalResource.ownerDispatchId='different';
      worker.state='stopped';worker.stage='process_stopped';dispatch.lastFailure='stopped';dispatch.status='failed';
    }
  }
  out({ok:true,result:{dispatch,worker,terminalResource}});
}else if(group==='orchestration' && cmd==='inbox' && flag==='--run' && selector==='run'){
  const row={type:'worker_done',id:'msg',run_id:'run',from_handle:'sender',
    payload:JSON.stringify({dispatchId:'d',taskId:'task',outcome:'succeeded'})};
  if(process.env.NOTICE==='reply')row.type='status';
  if(process.env.NOTICE==='noTask')row.payload=JSON.stringify({dispatchId:'d',outcome:'succeeded'});
  if(process.env.NOTICE==='noDispatch')row.payload=JSON.stringify({taskId:'task',outcome:'succeeded'});
  if(process.env.NOTICE==='failed')row.payload=JSON.stringify({dispatchId:'d',taskId:'task',outcome:'failed'});
  out({ok:true,result:{messages:process.env.NOTICE==='missing'?[]:process.env.TWICE?[row,{...row,id:'other'}]:[row]}});
}else if(group==='agent' && cmd==='models' && flag==='--agent' && selector==='codex' &&
    rest[0]==='--worktree' && rest.slice(2).join(' ')==='--environment local --json'){
  require('node:fs').appendFileSync(${JSON.stringify(calls)},rest[1]+'\\n');
  if(rest[1]===addresses[2] && process.env.CLIENT_UNAVAILABLE){
    out({ok:false,error:{code:'model_catalog_unavailable'}});process.exitCode=1;
  }else if(rest[1]==='id:folder' && !process.env.ROOT_OK){
    out({ok:false,error:{code:process.env.ROOT_ERROR||'resource_server_mismatch',message:'private'}});process.exitCode=1;
  }else out({ok:true,result:{origin:'probe',agent:'codex',models:[{id:'vendor/model',efforts:[{value:'low'}]}]}});
}else process.exit(1);`,{mode:0o700});
  const args=['probe','Atlas',exe,'codex','low',folder];
  reject(...args,...sources);
  // Windows の報告と同じく Server の元パスだけは直接照会できない。
  env.MEMBER_ONLY='1';
  const mixed=['register','Atlas',exe,sources[0],'--members',folder,sources[1]];
  const failed=exec('register','Atlas',exe,...sources);
  assert.equal(failed.status,1);
  assert.match(failed.stderr,/--members/);
  reject(...mixed); // checkout と元 Git のリンクが存在しない
  for (const [i,path] of sources.entries()) {
    const git=(...args)=>execFileSync('git',['-C',path,...args],{env:{...env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'},stdio:'pipe'});
    git('init','-b','base');
    git('-c','user.name=Trial','-c','user.email=trial@example.invalid','commit','--allow-empty','-m','base');
    git('worktree','add','-b','trial',children[i]);
  }
  for (const key of ['WRONG_MEMBER','EXTRA']) {
    env[key]='1';
    reject(...mixed);
    delete env[key];
  }
  assert.deepEqual(ok('list','Atlas').repos,[]);
  // Windows 1.4.322 は両方の repoId を省略し、Server の子も直接照会できない。
  env.WINDOWS_CASE='1';
  ok('product','Beacon','vendor/model');
  const windows=[...mixed];
  windows[1]='Beacon';
  env.CHILD_ERROR='selector_ambiguous';
  const ambiguous=exec(...windows);
  assert.equal(ambiguous.status,1);
  assert.match(ambiguous.stderr,/子の照会 2/);
  assert.ok(!ambiguous.stderr.includes(root));
  delete env.CHILD_ERROR;
  env.BAD_DIR='1';
  assert.match(exec(...windows).stderr,/Git 双方向リンク 2/);
  delete env.BAD_DIR;
  assert.deepEqual(ok('targets','Beacon').paths,[]);
  // 2 件目の既存登録と競合しても、先に追加した単体 Git を残さない。
  ok('product','Delta','vendor/model');
  ok('repo','Delta',sources[1],'r','w','s');
  reject('register','Delta',...windows.slice(2));
  assert.deepEqual(ok('targets','Delta').paths,[sources[1]]);
  reject('repo','Delta',sources[0],'r2','w2','id:repo0::'+sources[0]);
  env.USE_ID=env.BAD_ID='1';
  reject(...windows);
  delete env.BAD_ID;
  env.CHANGED='1';
  reject(...windows);
  delete env.CHANGED;
  // 対象の変更は拒否し、引数の末尾区切りとメンバーの表示順だけの差は許容。
  env.SWAP='1';
  assert.equal(ok(...windows.slice(0,-1),sources[1]+'/')[1].folderOnly,true);
  delete env.SWAP;
  delete env.USE_ID;
  assert.equal(ok('list','Beacon').repos.find(r=>r.path===sources[0]).selector,'id:repo0::'+sources[0]);
  const targets=ok('targets','Beacon');
  assert.deepEqual(targets.paths,sources);
  assert.deepEqual(targets.folderOnly,[sources[1]]);
  const only=ok('list','Beacon').repos.find(r=>r.path===sources[1]);
  assert.equal(only.repo,null);
  assert.equal(only.selector,null);
  assert.equal(only.checkout,children[1]);
  const unavailable=exec('prepare','Beacon',exe,'codex','low','案件','範囲','条件',folder,...sources);
  assert.equal(unavailable.status,1);
  assert.match(unavailable.stderr,/selector_not_found/);
  assert.deepEqual(ok('pending','Beacon').tasks,[]);
  reject('probe','Beacon',exe,'codex','low',folder,...sources);
  reject('prepare','Beacon',exe,'codex','low','単体不可','範囲','条件',sources[1]);
  assert.ok(!existsSync(calls));
  reject('repo','Beacon',sources[1],'r','w','s');
  delete env.WINDOWS_CASE;
  env.SWAP='1';
  ok(...mixed);
  delete env.SWAP;
  const registered=ok('list','Atlas').repos;
  assert.equal(registered.find(r=>r.path===sources[0]).selector,'identity:wt2:local:a');
  assert.equal(registered.find(r=>r.path===sources[1]).selector,'identity:wt2:local:d');
  reject('prepare','Atlas',exe,'codex','low','単体不可','範囲','条件',sources[1]);
  reject(...args,sources[0]);
  reject(...args,sources[0],sources[0]);
  env.WRONG_MEMBER='1';
  reject(...args,...sources);
  delete env.WRONG_MEMBER;
  assert.ok(!existsSync(calls));
  const result=exec(...args,...sources);
  assert.equal(result.status,1);
  assert.deepEqual(JSON.parse(result.stdout),{common:'resource_server_mismatch',members:['LISTED','LISTED']});
  assert.equal(result.stderr,'');
  assert.equal(readFileSync(calls,'utf8'),'id:folder\nidentity:wt2:local:c\nidentity:wt2:local:d\n');
  const prepare=title=>['prepare','Atlas',exe,'codex','low',title,'範囲','条件',folder,...sources];
  assert.deepEqual(ok('targets','Atlas').paths,sources);
  reject(...prepare('不足').slice(0,-1));
  env.ROOT_ERROR='model_catalog_unavailable';
  const blocked=exec(...prepare('保留'));
  delete env.ROOT_ERROR;
  assert.equal(blocked.status,1);
  const waiting=JSON.parse(blocked.stdout);
  assert.equal(waiting.ready,false);
  assert.ok(!('selector' in waiting));
  const accept=(id,revision=1)=>['accept','Atlas',String(id),String(revision),exe,'d','報告','受入','証拠'];
  reject(...accept(waiting.id));
  assert.equal(ok('show','Atlas','2').status,'waiting');

  const task=ok(...prepare('確認'));
  assert.equal(task.selector,'id:folder');
  assert.equal(task.ready,false);
  assert.equal(task.standby,true);
  reject(...prepare('確認'));
  const check=(t,rev,dispatch,mode)=>{
    env.CHECK=mode;
    const result=ok('check-worker','Atlas',String(t.id),String(rev),exe,dispatch,'run');
    delete env.CHECK;
    return result.action;
  };
  reject(...accept(task.id));
  assert.equal(check(task,1,'first','wrong'),'stop');
  reject('check-worker','Atlas','3','2',exe,'other','run');
  assert.equal(check(task,2,'first','stopped'),'replace');
  reject('check-worker','Atlas','3','3',exe,'first','run');
  reject('check-worker','Atlas','3','3',exe,'unrelated','run');
  env.CHECK='other_task';
  reject('check-worker','Atlas','3','3',exe,'d','run');
  assert.equal(check(task,3,'d','match'),'proceed');
  // 受入前には割当記録がなくても照合済み。別件の waiting と区別できる。
  const active=ok('show','Atlas','3');
  assert.deepEqual(active.dispatches,[]);
  assert.equal(active.placement.checks.at(-1).action,'proceed');
  assert.equal(ok('pending','Atlas').tasks.find(t=>t.id===waiting.id).status,'waiting');
  reject('check-worker','Atlas','3','4',exe,'d','run');
  for(const [key,value] of Object.entries({TWICE:'1',START:'2000-01-01 00:00:00',BRANCH:'other',WRONG_MEMBER:'1'})){
    env[key]=value;
    reject(...accept(task.id,4));
    delete env[key];
    assert.deepEqual(ok('show','Atlas','3').dispatches,[]);
  }
  for(const mode of ['changed','incomplete']){
    env.CHECK=mode;
    reject(...accept(task.id,4));
    delete env.CHECK;
    assert.deepEqual(ok('show','Atlas','3'),active);
  }
  // 通常返信・未着・失敗を受け入れず、確認待ちから同じ割当の通知を再確認する。
  const unrelated=ok('show','Atlas',String(waiting.id));
  for(const notice of ['reply','missing','failed','noTask','noDispatch']){
    env.NOTICE=notice;
    reject(...accept(task.id,4));
    delete env.NOTICE;
    assert.deepEqual(ok('show','Atlas','3'),active);
  }
  ok('progress','Atlas','3','4','waiting','同じ割当の完了通知を確認');
  const paused=ok('show','Atlas','3');
  assert.equal(paused.status,'waiting');
  assert.deepEqual(paused.placement.checks,active.placement.checks);
  // 未受入の控えから再開しても、照合済みの割当を新規扱いしない。
  const resumed=join(root,'Resume');
  ok('restore',ok('backup').backup,resumed);
  env.OWC_HOME=resumed;
  assert.deepEqual(ok('show','Atlas','3'),paused);
  reject(...prepare('確認'));
  reject('check-worker','Atlas','3','5',exe,'d','run');
  reject(...accept(task.id,4));
  assert.deepEqual(ok('show','Atlas','3'),paused);
  const acceptLong=message=>['accept','Atlas',String(task.id),String(paused.revision),exe,'d','run',folder,message,'報告','受入','証拠'];
  env.TWICE='1';
  reject(...acceptLong('msg'));
  delete env.TWICE;
  assert.deepEqual(ok('show','Atlas','3'),paused);
  reject(...acceptLong('other'));
  assert.deepEqual(ok('show','Atlas','3'),paused);
  env.WORKER_SHOW_UNAVAILABLE='1';
  reject(...accept(task.id,5));
  reject('complete','Atlas','3','5','済','根拠');
  assert.deepEqual(ok('show','Atlas','3'),paused);
  assert.deepEqual(ok('show','Atlas',String(waiting.id)),unrelated);
  delete env.WORKER_SHOW_UNAVAILABLE;
  assert.equal(ok(...accept(task.id,5)).revision,8);
  reject(...accept(task.id,5));
  reject(...accept(task.id,8));
  assert.deepEqual(ok('show','Atlas',String(waiting.id)),unrelated);
  env.ROOT_OK='1';
  assert.deepEqual(ok(...args,...sources),{common:'LISTED',members:['LISTED','LISTED']});
  const twice=ok(...prepare('再不一致'));
  assert.equal(twice.ready,true);
  const twiceId=String(twice.id);
  const showTwice=()=>ok('show','Atlas',twiceId);
  const restoreTwice=(action,revision)=>{
    const before=showTwice();
    assert.equal(before.revision,revision);
    assert.equal(before.placement.checks.at(-1).action,action);
    const restored=join(root,'Resume-'+action);
    ok('restore',ok('backup').backup,restored);
    env.OWC_HOME=restored;
    assert.deepEqual(showTwice(),before,action);
    return before;
  };
  assert.equal(check(twice,1,'a','wrong'),'stop');
  restoreTwice('stop',2);
  assert.equal(check(twice,2,'a','stopped'),'replace');
  const replaced=restoreTwice('replace',3);
  env.CHECK='stopped';
  reject('check-worker','Atlas',twiceId,String(replaced.revision),exe,'a','run');
  delete env.CHECK;
  assert.deepEqual(showTwice(),replaced);
  assert.equal(check(twice,3,'b','wrong'),'stop');
  assert.equal(check(twice,4,'b','stopped'),'hold');
  const held=restoreTwice('hold',5);
  env.CHECK='match';
  reject('check-worker','Atlas',twiceId,String(held.revision),exe,'c','run');
  delete env.CHECK;
  assert.deepEqual(showTwice(),held);
  reject('complete','Atlas',twiceId,String(held.revision),'済','根拠');
  assert.deepEqual(showTwice(),held);
  assert.deepEqual(ok('show','Atlas',String(waiting.id)),unrelated);
  for (const mode of ['unknown','external','missing','reused']){
    const test=ok(...prepare(mode));
    reject('check-worker','Atlas',String(test.id),'1',exe,'a','run');
    assert.equal(check(test,1,mode,mode),'hold');
    reject('check-worker','Atlas',String(test.id),'2',exe,mode,'run');
  }
  for(const [mismatch,mode] of [['wrong','stop_unknown'],['effort','releasing'],['effective','foreign']]){
    const test=ok(...prepare(mode));
    assert.equal(check(test,1,mode,mismatch),'stop');
    assert.equal(check(test,2,mode,mode),'hold');
    assert.equal(ok('show','Atlas',String(test.id)).placement.checks[0].stopped,false);
    reject('check-worker','Atlas',String(test.id),'3',exe,mode,'run');
  }
  const restored=join(root,'Restored');
  ok('restore',ok('backup').backup,restored);
  env.OWC_HOME=restored;
  assert.deepEqual(ok('targets','Beacon'),targets);
  env.WINDOWS_CASE=env.RESOLVED='1';
  assert.deepEqual(ok('probe','Beacon',exe,'codex','low',folder,...sources),{common:'LISTED',members:['LISTED','LISTED']});
  delete env.WINDOWS_CASE;
  delete env.RESOLVED;
  const done=ok('show','Atlas','3');
  assert.equal(done.status,'completed');
  assert.deepEqual(done.placement.checks.map(c=>c.action),['replace','proceed']);
  assert.deepEqual(done.placement.members.map(m=>m.checkout),children);
  assert.equal(done.dispatches[0].message,'msg');
  // Y は共通ルートの失敗と、唯一の子の照会失敗を区別する。
  delete env.ROOT_OK;
  env.CLIENT_ONLY='1';
  const y=ok(...prepare('単一メンバー').slice(0,-1));
  assert.deepEqual(y.diagnosis,{common:'resource_server_mismatch',members:['LISTED'],ready:false});
  assert.equal(y.standby,true);
  env.CLIENT_UNAVAILABLE='1';
  const bad=exec(...prepare('子の照会不可').slice(0,-1));
  assert.equal(bad.status,1);
  const blockedChild=JSON.parse(bad.stdout);
  assert.deepEqual(blockedChild.diagnosis.members,['model_catalog_unavailable']);
  assert.equal(blockedChild.standby,false);
  assert.ok(!('selector' in blockedChild));
  delete env.CLIENT_UNAVAILABLE;
  delete env.CLIENT_ONLY;
  const single=ok(...prepare('単体').slice(0,8),sources[0]);
  assert.equal(single.selector,'identity:wt2:local:a');
  assert.equal(ok('show','Atlas',String(single.id)).placement.multi,false);
  assert.equal(ok('show','Atlas','1').revision,1);
});

test('説明文が操作名に混ざっても引数を表示せず操作の誤りを知らせる',t=>{
  const {exec,ok}=fixture(t);
  const r=exec('first','run','pending','Atlas');
  assert.equal(r.status,1);
  assert.match(r.stderr,/操作名.*pending/);
  assert.doesNotMatch(r.stderr,/first|Atlas|Node.js/);
  assert.equal(ok('show','Atlas','1').revision,1);
});

test('読み取り専用の DB は更新せず権限の確認を案内する',
  {skip:process.platform==='win32'||process.getuid?.()===0},async t=>{
  const {exec,ok,home}=fixture(t);
  const {chmodSync}=await import('node:fs');
  const file=join(home,'workspace.db');
  chmodSync(file,0o400);
  try {
    const r=exec('progress','Atlas','1','1','waiting','照合');
    assert.equal(r.status,1);
    assert.match(r.stderr,/読み取り専用/);
    assert.ok(!r.stderr.includes(home));
    assert.equal(ok('show','Atlas','1').revision,1);
  } finally {chmodSync(file,0o600);}
});

test('一括受入は実行先・送信元・完了状態を照合し、最後の完了に失敗しても途中まで保存しない',
  {skip:process.platform==='win32'},async t=>{
  const {root,ok,reject,env}=fixture(t);
  const {mkdirSync,writeFileSync}=await import('node:fs');
  const exe=join(root,'orca'),repo=join(root,'Client');
  mkdirSync(join(repo,'.git'),{recursive:true});
  writeFileSync(exe,`#!/usr/bin/env node
const args=process.argv.slice(2);
const mode=process.env.TRIAL_FAILURE;
const worktree={id:'wt',hostId:'local',repoId:'client',path:${JSON.stringify(repo)},isArchived:false,isBare:false,
  address:{environment:'local',worktree:'identity:wt2:local:client'}};
const requested={agent:'codex',model:'vendor/model',effort:'low'};
const effective={...requested,effort:mode==='effort'?'high':'low'};
const worker={dispatchId:'d',worktreeId:'wt',state:'succeeded',stage:'settled',agentTerminalHandle:'sender',
  startOptions:{launch:{requested,effective},runtime:{source:mode==='missing'?'unknown':'admitted',model:'vendor/model',effort:'low'}}};
const dispatch={id:'d',runId:'run',taskId:'task',status:'completed',failureCount:mode==='failed'?1:0,assigneeHandle:'sender'};
const payload={dispatchId:'d',taskId:mode==='task'?'other':'task',outcome:'succeeded'};
const msg={id:'msg',type:'worker_done',run_id:'run',from_handle:mode==='sender'?'other':'sender',
  payload:JSON.stringify(payload),body:'private'};
let result;
if(args[0]==='worktree')result={worktree};
else if(args.join(' ')==='orchestration worker-show --dispatch d --full --environment local --json')result={worker,dispatch};
else if(args.join(' ')==='orchestration inbox --run run --full --environment local --json')result={messages:[msg]};
else process.exit(1);
console.log(JSON.stringify({ok:true,result}));`,{mode:0o700});
  ok('register','Atlas',exe,repo);
  const args=(rev,msg='msg')=>['accept','Atlas','1',rev,exe,'d','run',repo,msg,'報告','受入済み','照合記録'];
  for(const failure of ['effort','failed','task','sender','missing']){
    env.TRIAL_FAILURE=failure;
    reject(...args('1'));
  }
  delete env.TRIAL_FAILURE;
  reject(...args('1','unknown'));
  assert.deepEqual(ok('show','Atlas','1').dispatches,[]);
  ok('dispatch','Atlas','1','1','other','r','t','w','vendor/model');
  reject(...args('2'));
  const before=ok('show','Atlas','1');
  assert.equal(before.revision,2);
  assert.deepEqual(before.dispatches.map(d=>d.dispatch),['other']);
  ok('receipt','Atlas','1','2','other','m','先行報告','確認','根拠');
  assert.deepEqual(ok(...args('3')),{id:1,revision:6,status:'completed'});
  reject(...args('3'));
  const after=ok('show','Atlas','1');
  assert.equal(after.dispatches.length,2);
  assert.equal(after.dispatches.find(d=>d.dispatch==='d').message,'msg');
  assert.doesNotMatch(JSON.stringify(after),/private|sender/);
});

test('Bot の担当製品を指定すると別製品や管理操作を拒否する',t=>{
  const {ok,reject,env}=fixture(t);
  ok('product','Beacon','vendor/model');
  env.OWC_PRODUCT='Atlas';
  reject('pending','Beacon');
  reject('task','Beacon','別件','範囲','条件','次手');
  reject('backup');
  reject('setup');
  reject('register','Atlas','file','path');
  assert.equal(ok('pending','Atlas').tasks.length,1);
  delete env.OWC_PRODUCT;
  assert.deepEqual(ok('pending','Beacon').tasks,[]);
});

test('UTC の年越しを挟む日次控えと手動控えから未完了案件を再開する',t=>{
  const {tool,env,root}=fixture(t);
  const at=(now,home=env.OWC_HOME)=>{
    const clock=`import { mock } from 'node:test';
mock.timers.enable({apis:['Date'],now:Date.parse(${JSON.stringify(now)})});`;
    return (...args)=>spawnSync(process.execPath,
      ['--import',`data:text/javascript,${encodeURIComponent(clock)}`,tool,...args],
      {env:{...env,OWC_HOME:home,TZ:'Pacific/Honolulu'},encoding:'utf8',timeout:15000});
  };
  const ok=(run,...args)=>{
    const result=run(...args);
    assert.equal(result.status,0,result.error?.message??result.stderr);
    return JSON.parse(result.stdout);
  };
  const lastDay=at('2099-12-31T23:59:00Z');
  const newYear='2100-01-01T00:01:00Z';
  const firstDay=at(newYear);
  const show=(run,id)=>ok(run,'show','Atlas',id);
  const restore=(backup,folder)=>{
    const home=join(root,folder);
    ok(firstDay,'restore',backup,home);
    return at(newYear,home);
  };

  const initial=ok(lastDay,'list','Atlas');
  const waiting=ok(lastDay,'task','Atlas','集計の確認','集計','件数一致','担当者を確認');
  const waitingId=String(waiting.id);
  ok(lastDay,'progress','Atlas',waitingId,String(waiting.revision),'waiting','割当前の確認待ち');
  const assignment=['dispatch-search','run-search','task-search','worker-search','vendor/model'];
  const assigned=ok(lastDay,'dispatch','Atlas','1',String(initial.tasks[0].revision),...assignment);
  const beforeRollover=[show(lastDay,'1'),show(lastDay,waitingId)];

  ok(firstDay,'progress','Atlas',waitingId,String(beforeRollover[1].revision),'waiting','担当確定待ち');
  ok(firstDay,'progress','Atlas','1',String(assigned.revision),'active','同じ割当の報告を確認');
  const beforeRestore=[show(firstDay,'1'),show(firstDay,waitingId)];

  const december=restore('2099-12-31.db','December');
  assert.deepEqual(ok(december,'list','Atlas'),initial);
  const january=restore('2100-01-01.db','January');
  assert.deepEqual([show(january,'1'),show(january,waitingId)],beforeRollover);

  const {backup}=ok(firstDay,'backup');
  assert.match(backup,/^[a-f0-9-]{36}\.db$/);
  const resumed=restore(backup,'Resumed');
  const working=show(resumed,'1');
  const other=show(resumed,waitingId);
  assert.deepEqual([working,other],beforeRestore);
  assert.equal(working.status,'active');
  assert.deepEqual(working.dispatches.map(d=>[d.dispatch,d.run,d.orcaTask,d.message]),
    [[assignment[0],assignment[1],assignment[2],null]]);
  assert.equal(other.status,'waiting');
  assert.deepEqual(other.dispatches,[]);

  for (const task of [working,other]) {
    const duplicate=resumed('dispatch','Atlas',String(task.id),String(task.revision),...assignment);
    assert.equal(duplicate.status,1,duplicate.error?.message??duplicate.stderr);
  }
  assert.deepEqual([show(resumed,'1'),show(resumed,waitingId)],beforeRestore);
  const report=ok(resumed,'receipt','Atlas','1',String(working.revision),assignment[0],
    'message-search','検索結果を確認','受入可','試験結果が一致');
  assert.equal(ok(resumed,'complete','Atlas','1',String(report.revision),'受入済み','試験結果が一致').status,'completed');
  const done=show(resumed,'1');
  assert.equal(done.status,'completed');
  assert.deepEqual(done.dispatches.map(d=>[d.dispatch,d.message]),[[assignment[0],'message-search']]);
  assert.deepEqual(show(resumed,waitingId),other);
  assert.deepEqual(ok(resumed,'pending','Atlas').tasks.map(t=>t.id),[waiting.id]);
  assert.deepEqual([show(firstDay,'1'),show(firstDay,waitingId)],beforeRestore);
});
