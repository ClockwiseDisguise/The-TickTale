import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { check, id, ledger, LabError, openStore, positive } from './store.mjs';
import { createScheduler, publicBatch } from './scheduler.mjs';
import { createProviders } from './providers.mjs';
import { screenSample } from './evaluation.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2'};
export async function buildUI() {
  const webRoot=join(root,'apps/web');
  const {build}=await import(pathToFileURL(createRequire(join(webRoot,'package.json')).resolve('vite')).href);
  const output=await build({root:join(webRoot,'speech-lab'),configFile:false,publicDir:false,envFile:false,logLevel:'error',
    esbuild:{jsx:'automatic'},build:{target:'es2022',write:false,emptyOutDir:false,rollupOptions:{input:join(webRoot,'speech-lab/index.html')}}});
  const files=new Map(output.output.map(f=>['/'+f.fileName, f.type==='asset'?f.source:f.code]));
  for (const name of ['icon.webp','Dumbledor-BeNieQjr.woff2',...Array.from({length:8},(_,i)=>'persona-avatar/'+(i+1)+'.jpg')])
    files.set('/'+name,readFileSync(join(root,'public',name)));
  return files;
}
async function readInput(req) {
  check(req.headers['content-type']==='application/json'&&req.headers['x-lab-action']==='1','请从本机控制台操作');
  let length=0;
  const chunks=[];
  for await (const chunk of req) {
    length+=chunk.length;
    check(length<=1_000_000,'内容超过 1 MB，请分局导入');
    chunks.push(chunk);
  }
  let command;
  try {command=JSON.parse(Buffer.concat(chunks).toString())} catch {check(false,'无效请求')}
  check(command&&typeof command==='object'&&!Array.isArray(command),'无效指令');
  return command;
}

const outline=({id,seq,name,mode,status,created,focus,reason,maxGames,spent,budget,games,pairs,best})=>({
  id,seq,name,mode,status,created,focus,reason,maxGames,spent,budget,best,played:games.length,groups:pairs.length
});
export async function serve({port=5196,dir=join(root,'.data/speech-lab'),allowNetwork=false,allowTests=false,files=new Map(),arena,probes,pace}={}) {
  const clients=new Set();
  let timer;
  function notify() {
    if(timer)return;
    timer=setTimeout(()=>{timer=null;for(const client of clients)client.write('data: refresh\n\n')},150);
  }
  let revision='local';
  try {revision=execFileSync('git',['rev-parse','--short=10','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim()}catch{}
  const store=openStore(dir);
  const canTest=allowNetwork||allowTests;
  const providers=createProviders(dir,{allowNetwork:canTest});
  const scheduler=createScheduler({store,providers,notify,allowNetwork,arena,probes,pace,revision});
  const testing=new Set();
  async function mutate(path,body) {
    if(path==='/api/start') {
      check(!testing.size,'等待连接测试完成');
      return {id:scheduler.start(body)};
    }
    if(path==='/api/control'){scheduler.command(body);return {}}
    if(path==='/api/sample'){
      check(body.authorized===true,'请确认你有权使用该素材');
      const input={bvid:body.bvid,title:body.title,transcript:body.transcript};
      check(typeof input.transcript==='string' && typeof input.title==='string' && typeof input.bvid==='string','请填写样本信息');
      let item;
      try {item=screenSample(input)} catch {check(false,'样本格式错误，请按导入示例检查内容')}
      const pool=store.list('sample');
      check(!pool.some(s=>s.accepted&&(s.bvid===item.bvid||s.fingerprint===item.fingerprint&&item.fingerprint)),'该 BV 号或同局内容已经收录');
      const group=['calibration','holdout'].includes(body.group)?body.group:'development';
      const sample={...item,id:pool.find(s=>!s.accepted&&s.bvid===item.bvid)?.id??id(),group,created:Date.now(),excluded:false};
      store.save('sample',sample);
      return {id:sample.id};
    }
    if(path==='/api/exclude'){
      const sample=store.find('sample',body.id);
      check(sample,'找不到这份素材');
      sample.excluded=!!body.value;
      store.save('sample',sample);
      if(sample.excluded) for (const b of store.list('batch')) if(b.sampleIds.includes(sample.id)){
        const row=scheduler.find(b.id);
        row.invalidated=true;
        row.log.unshift({at:Date.now(),text:'参考样本被剔除，请重新对照'});
        store.save('batch',row);
      }
      return {};
    }
    if(path==='/api/provider'||path==='/api/remove'){
      check(!testing.size && (!scheduler.active?.profile || scheduler.active.profile!==body.id),'该配置正在使用中');
      if(path==='/api/remove'){providers.remove(body.id);return {}}
      return providers.save(body);
    }
    if(path==='/api/test'){
      check(canTest && body.confirm===true,'此进程未授权付费连接测试');
      check(!testing.size&&!scheduler.active,'请等待当前任务结束');
      const profile=providers.list().find(p=>p.id===body.id);
      check(profile,'接口不存在');
      const row={id:id(),created:Date.now(),profile:body.id,model:profile.model,budget:positive(body.budget,2000),spent:0,reserved:0,charges:[],status:'running'};
      testing.add(row.id);store.save('test',row);notify();
      try{
        const receipt=await providers.test(body.id,ledger(row,()=>store.save('test',row)),AbortSignal.timeout(30000));
        row.status=receipt.ok?'completed':'failed';
        row.message=receipt.message;
        row.usage=receipt.usage;
        row.httpStatus=receipt.status;
        return {...receipt,budget:row.budget,spent:row.spent,reserved:row.reserved};
      } finally {
        if(row.status==='running')row.status='failed';
        testing.delete(row.id);store.save('test',row);notify();
      }
    }
    throw new LabError('未知指令');
  }
  let origin;
  const server=createServer(async(req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const reply=(status,data)=>{
      res.writeHead(status,{'Content-Type':'application/json;charset=utf-8'});
      res.end(JSON.stringify(data));
    };
    try{
      if(!origin || 'http://'+req.headers.host!==origin || (req.headers.origin && req.headers.origin!==origin)
        || (req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
        return reply(403,{error:'仅允许本机同源访问'});
      }
      const url=new URL(req.url,origin);
      const path=url.pathname==='/'?'/index.html':url.pathname;
      if(req.method==='GET'&&files.has(path)){
        res.writeHead(200,{'Content-Type':mime[extname(path)]||'application/octet-stream'});
        return res.end(files.get(path));
      }
      if(req.method==='GET'&&path==='/api/events'){
        res.writeHead(200,{'Content-Type':'text/event-stream',Connection:'keep-alive'});
        clients.add(res);res.write('data: ready\n\n');
        res.on('close',()=>clients.delete(res));
        return;
      }
      if(req.method==='GET'&&path==='/api/state'){
        const rows=store.list('batch');
        const focus=url.searchParams.get('id');
        const batch=focus?rows.find(b=>b.id===focus):rows[0];
        return reply(200,{allowNetwork,canTest,revision,active:scheduler.active?.id,testing:!!testing.size,
          batches:rows.map(outline),batch:publicBatch(batch),profiles:providers.list(),
          samples:store.list('sample').map(({events,...s})=>({...s,count:events?.filter(e=>e.kind==='speech').length??0})),
          tests:store.list('test').slice(0,10).map(({charges,...r})=>r)});
      }
      if(req.method==='GET'&&path==='/api/sample'){
        const sample=store.find('sample',url.searchParams.get('id')||'');
        check(sample,'样本不存在');
        return reply(200,sample);
      }
      if(req.method==='POST'&&path.startsWith('/api/')){
        check(req.headers.origin===origin,'请从本机控制台操作');
        const result=await mutate(path,await readInput(req));
        notify();
        return reply(200,result);
      }
      reply(404,{error:'找不到页面'});
    }catch(e){
      reply(400,{error:e instanceof LabError?e.message:'操作失败，请检查输入或本机服务状态'});
    }
  });
  try{
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,'127.0.0.1',()=>{
        origin='http://127.0.0.1:'+server.address().port;
        store.recover();resolve();
      });
    });
  }catch(e){store.close();throw e}
  return {origin,async close(){
    scheduler.stop();
    for(const c of clients)c.end();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    while(scheduler.active||testing.size) await new Promise(resolve=>setTimeout(resolve,50));
    clearTimeout(timer);store.close();
  }};
}
