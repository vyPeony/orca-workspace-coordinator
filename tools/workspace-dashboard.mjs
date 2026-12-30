import { registrations } from '../dist/workspace.mjs';
import { hasPlacements, hasContext, historyQuery, selectionWarning } from '../dist/worker-record.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

function snapshot(db,params) {
  const product=params.get('product')||'', status=params.get('status')||'', search=params.get('q')||'';
  const offset=Number(params.get('offset'));
  if (!Number.isSafeInteger(offset)||offset<0) throw new Error();
  const match=" WHERE (?='' OR product=?) AND instr(lower(title||' '||scope||' '||criteria||' '||next||' '||result),lower(?))>0";
  const args=[product,product,search.trim()];
  const filter=match+" AND (?='' OR status=?)";
  db.exec('BEGIN');
  try {
    const products=db.prepare('SELECT product,model FROM products ORDER BY product').all();
    const counts=db.prepare('SELECT status,count(*) AS n FROM tasks'+match+' GROUP BY status').all(...args);
    const total=counts.reduce((n,c)=>n+(!status||status===c.status?c.n:0),0);
    const tasks=db.prepare('SELECT * FROM tasks'+filter+' ORDER BY updated DESC,id DESC LIMIT 30 OFFSET ?').all(...args,status,status,offset);
    const history=db.prepare(historyQuery(hasContext(db),true));
    const placement=hasPlacements(db)?db.prepare('SELECT snapshot FROM task_placements WHERE task=?'):null;
    for (const task of tasks) {
      task.history=history.all(task.id).map(d=>({...d,warning:selectionWarning(d)}));
      const saved=JSON.parse(placement?.get(task.id)?.snapshot??'null');
      if (saved) task.placement={root:saved.root,diagnosis:saved.diagnosis,
        members:saved.members.map(({source,checkout,branch,head})=>({source,checkout,branch,head}))};
    }
    const repos=db.prepare(`SELECT product,path,selector IS NULL AS folderOnly FROM ${registrations(db)}
      WHERE ?='' OR product=? ORDER BY product,path`).all(product,product);
    return {products,counts,total,tasks,repos};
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
      if (params.get('version')===String(version)) return finish(204);
      res.setHeader('Content-Type','application/json');
      return finish(200,JSON.stringify({version,...snapshot(db,params)}));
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
