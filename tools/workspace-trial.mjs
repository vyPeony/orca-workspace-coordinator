import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import { once } from 'node:events';

const tool=fileURLToPath(new URL('./workspace.mjs',import.meta.url));
const root=mkdtempSync(join(realpathSync.native(tmpdir()),'owc-trial-'));
const env={ ...process.env, OWC_HOME:join(root,'Private') };
function run(...args) {
  const result=spawnSync(process.execPath,[tool,...args],{env,encoding:'utf8',timeout:15000});
  assert.equal(result.status,0);
  return JSON.parse(result.stdout);
}
try {
  assert.ok(process.argv.length===2 || (process.argv.length===3 && process.argv[2]==='--open'));
  const prepared=spawnSync(process.execPath,[fileURLToPath(new URL('./verify.mjs',import.meta.url)),'--prepare-codex'],
    {env:{...env,TMPDIR:root,TEMP:root,TMP:root},encoding:'utf8',timeout:30000});
  assert.equal(prepared.status,0);
  const atlas=prepared.stdout.trim().split(/\r?\n/).at(-1);
  run('init');
  for(const product of ['Atlas','Beacon']) run('product',product,'vendor/trial');
  for (const name of ['Client','Server','Common']) {
    run('repo','Atlas',join(atlas,name),'trial-'+name,'trial-local','trial-'+name);
  }
  assert.equal(run('list','Atlas').repos.length,3);
  const a=run('task','Atlas','検索機能の確認','Client の読み取り','一致件数を確認','検索結果を比較');
  const b=run('task','Beacon','通知の確認','Server の読み取り','通知を確認','結果を比較');
  await Promise.all([['Atlas',a],['Beacon',b]].map(async ([product,task])=>{
    const child=spawn(process.execPath,[tool,'progress',product,String(task.id),'1','waiting','結果を確認'],{env,stdio:'ignore',timeout:15000});
    assert.equal((await once(child,'exit'))[0],0);
  }));
  assert.equal(run('list','Beacon').tasks.length,1);
  run('dispatch','Atlas',String(a.id),'2','dispatch-a','run-a','task-a','worker-a','vendor/trial');
  run('receipt','Atlas',String(a.id),'3','dispatch-a','message-a','一致','受入','架空の比較結果');
  // 架空 DB だけで未確定の更新中に接続を強制終了する。
  const interrupted=spawnSync(process.execPath,['--input-type=module','-e',`
    import { DatabaseSync } from 'node:sqlite';
    const db=new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA cache_size=1; BEGIN IMMEDIATE; UPDATE tasks SET title=hex(zeroblob(32768))");
    process.exit(77);
  `,join(env.OWC_HOME,'workspace.db')],{env,timeout:10000});
  assert.equal(interrupted.status,77);
  const {backup}=run('backup');
  assert.equal(run('show','Atlas',String(a.id)).title,'検索機能の確認');
  run('complete','Atlas',String(a.id),'4','検証完了','比較結果');
  const done=run('show','Atlas',String(a.id));
  assert.equal(done.status,'completed');
  assert.equal(done.dispatches.length,1);
  const restored=join(root,'Restored');
  run('restore',backup,restored);
  const original=env.OWC_HOME;
  env.OWC_HOME=restored;
  assert.equal(run('show','Atlas',String(a.id)).status,'waiting');
  env.OWC_HOME=original;
  console.log('架空 DB の同時更新・中断復旧・完了保持・別領域への復元に合格。Orca と Codex は未実施。');
  if (process.argv[2]) {
    console.log('Orca 先行検証用の親（未登録）',atlas);
    console.log('閲覧用 URL は共有しないでください。終了は Ctrl+C。');
    const viewer=spawn(process.execPath,[tool,'dashboard','--open'],{env,stdio:'inherit'});
    process.exitCode=(await once(viewer,'exit'))[0]??0;
  }
} catch {
  console.error('試験を中止しました。Node.js 26 以上とローカルの一時領域を確認してください。');
  process.exitCode=1;
}
