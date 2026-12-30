import { registrations } from '../dist/workspace.mjs';
import { hasPlacements, hasContext, historyQuery, selectionWarning } from '../dist/worker-record.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const week=7*24*60*60*1000;

function snapshot(db,params,version,now) {
  const view=params.get('view')||'tasks';
  const product=params.get('product')||'', search=(params.get('q')||'').trim();
  const status=view==='completed'?'completed':params.get('status')||'';
  const offset=Number(params.get('offset'));
  if (!Number.isSafeInteger(offset)||offset<0) throw new Error();
  const sort=params.get('sort');
  const order=sort==='oldest'?'updated,id':sort==='product'?'product,updated DESC,id DESC':'updated DESC,id DESC';
  db.exec('BEGIN');
  try {
    const products=db.prepare('SELECT product,model FROM products ORDER BY product').all();
    const repos=db.prepare(`SELECT product,path,selector IS NULL AS folderOnly FROM ${registrations(db)}
      WHERE ?='' OR product=? ORDER BY product,path`).all(product,product);
    if (view==='products') return {version,products,repos,counts:[],total:0,tasks:[]};

    const context=hasContext(db);
    const reasonsByTask=new Map();
    const records=db.prepare(`SELECT d.task,d.requested,d.effective,r.created AS received
      ${context?',c.agent,c.effectiveAgent,c.requestedEffort,c.effectiveEffort,c.runtimeModel,c.runtimeEffort':''}
      FROM dispatches d JOIN tasks t ON t.id=d.task LEFT JOIN receipts r USING(dispatch)
      ${context?'LEFT JOIN dispatch_context c USING(dispatch)':''}
      WHERE t.status!='completed' AND (?='' OR t.product=?)`);
    for (const record of records.iterate(product,product)) {
      const warning=selectionWarning(record);
      if (!warning && !record.received) continue;
      const reasons=reasonsByTask.get(record.task)??new Set();
      if (warning) reasons.add(warning);
      if (record.received) reasons.add('報告記録あり・タスク未完了');
      reasonsByTask.set(record.task,reasons);
    }

    const summary=new Map(products.filter(p=>!product||p.product===product).map(p=>
      [p.product,{product:p.product,active:0,waiting:0,completed:0,attention:0}]));
    const counts=new Map(), tasks=[];
    const rows=db.prepare(`SELECT id,product,status,updated FROM tasks WHERE (?='' OR product=?)
      AND (?='' OR instr(lower(title||' '||scope||' '||criteria||' '||next||' '||result),lower(?))>0)
      ORDER BY ${order}`);
    const detail=db.prepare('SELECT * FROM tasks WHERE id=?');
    const history=db.prepare(historyQuery(context,true));
    const placement=hasPlacements(db)?db.prepare('SELECT snapshot FROM task_placements WHERE task=?'):null;
    let total=0,expires=Infinity;
    for (const row of rows.iterate(product,product,search,search)) {
      const reasons=[...reasonsByTask.get(row.id)??[]];
      if (row.status==='waiting') reasons.unshift('確認待ち');
      if (row.status!=='completed') {
        const deadline=Date.parse(row.updated)+week;
        if (deadline<=now) reasons.push('7日以上更新なし');
        else expires=Math.min(expires,deadline);
      }
      const group=summary.get(row.product);
      group[row.status]++;
      if (reasons.length) group.attention++;
      if (view==='attention' && !reasons.length) continue;
      counts.set(row.status,(counts.get(row.status)??0)+1);
      if (status==='pending'?row.status==='completed':status && status!==row.status) continue;
      total++;
      if (total<=offset || tasks.length>=(view==='overview'?5:30)) continue;
      const task=detail.get(row.id);
      task.reasons=reasons;
      task.history=history.all(task.id).map(d=>({...d,warning:selectionWarning(d)}));
      const saved=JSON.parse(placement?.get(task.id)?.snapshot??'null');
      if (saved) task.placement={root:saved.root,diagnosis:saved.diagnosis,
        members:saved.members.map(({source,checkout,branch,head})=>({source,checkout,branch,head}))};
      tasks.push(task);
    }
    return {version:Number.isFinite(expires)?version+'.'+expires:version,
      products,counts:Array.from(counts,([status,n])=>({status,n})),total,tasks,repos,
      summary:view==='overview'?[...summary.values()]:undefined};
  } finally { db.exec('ROLLBACK'); }
}

export function serve(db,launch) {
  const secret=randomBytes(32).toString('hex');
  const nonce=randomBytes(20).toString('hex');
  const page=readFileSync(new URL('./dashboard.html',import.meta.url),'utf8').replaceAll('NONCE_VALUE',nonce);
  let origin;
  const server=createServer((req,res)=>{
    const finish=(code,body='')=>{res.writeHead(code);res.end(body);};
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`);
    if (req.method!=='GET'||'http://'+req.headers.host!==origin ||
        (req.headers.origin && req.headers.origin!==origin) ||
        !['none','same-origin',undefined].includes(req.headers['sec-fetch-site'])) return finish(403);
    if (req.url==='/') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return finish(200,page);
    }
    if (!req.url.startsWith('/data?') || req.headers.authorization!=='Bearer '+secret) return finish(403);
    try {
      const version=db.prepare('PRAGMA data_version').get().data_version;
      const params=new URL(req.url,origin).searchParams;
      const now=Date.now();
      const [previous,expires]=params.get('version')?.split('.')??[];
      if (previous===String(version) && (!expires || now<Number(expires))) return finish(204);
      res.setHeader('Content-Type','application/json');
      return finish(200,JSON.stringify(snapshot(db,params,version,now)));
    } catch { return finish(503); }
  });
  server.on('close',()=>db.close());
  server.listen(0,'127.0.0.1',()=>{
    origin='http://127.0.0.1:'+server.address().port;
    const url=origin+'/#'+secret;
    console.log(url);
    if (launch && process.platform==='win32') {
      spawn(join(process.env.SystemRoot,'explorer.exe'),[url],{stdio:'ignore'}).on('error',()=>console.error('表示した URL を開いてください。'));
    }
  });
}
