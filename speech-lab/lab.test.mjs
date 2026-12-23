import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {openStore,ledger} from './store.mjs';
import {createScheduler,publicBatch} from './scheduler.mjs';
import {serve} from './server.mjs';

const config={name:'离线测试',focus:'auto',mode:'offline',seed:200,budget:20,maxGames:4};
function temp(t){
  const folder=mkdtempSync(join(tmpdir(),'ticktale-lab-test-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  return folder;
}
const event=(seat,text)=>({seat,text,day:1,kind:'speech',at:3000});
async function arena({checkpoint,onEvent,variant}){
  await checkpoint();
  onEvent(event(1,'请问2号昨晚为什么这么说？'));
  await pause(4);
  await checkpoint();
  onEvent(event(2,variant.level?'我说的是我昨天不会举手。':'请问2号昨晚为什么这么说？'));
  return {reason:'outcome',day:1,transmissions:2};
}
async function finished(q){
  for(let i=0;q.active&&i<150;i++)await pause(10);
  assert(!q.active,'任务超时');
}
function fixture(t) {
  const store=openStore(temp(t));
  const q=createScheduler({store,arena,notify(){},pace:0});
  return {store,q};
}
test('预算在请求之前预占，重复式回执幂等，未知费用保留，重启不自动重试',t=>{
  const dir=temp(t);
  const s=openStore(dir);
  const row={id:'sample',status:'running',budget:10,spent:0,reserved:0,charges:[],games:[{status:'running'}]};
  const account=ledger(row,()=>s.save('batch',row));
  const settle=account.reserve(7);
  assert.throws(()=>account.reserve(4),/余额不足/);
  settle(3);settle(3);
  assert.equal(row.spent,3);
  account.reserve(4)(null);
  assert.equal(row.reserved,4);assert.equal(row.blocked,true);
  s.close();
  const s2=openStore(dir);s2.recover();
  const saved=s2.find('batch','sample');
  assert.equal(saved.status,'interrupted');assert.equal(saved.games[0].status,'interrupted');
  assert.equal(saved.spent+saved.reserved,7);
  s2.close();
});
test('暂停、接续、跑完本组停、匿名选择和回退只作用于实验记录',async t=>{
  const {store,q}=fixture(t);
  try{
    assert.throws(()=>q.start({...config,mode:'live',confirm:true}),/未授权/);
    assert.throws(()=>q.start({...config,maxGames:3}),/偶数/);
    const id=q.start(config);
    assert.throws(()=>q.start(config),/已有批次/);
    q.command({id,action:'pause'});
    await pause(70);
    const count=q.active.games.length;
    await pause(50);
    assert.equal(q.active.games.length,count);
    assert.equal(q.active.status,'paused');
    q.command({id,action:'drain'});
    await finished(q);
    const saved=q.find(id);
    assert.equal(saved.status,'completed');assert.equal(saved.games.length,2);
    assert.equal(saved.games[0].seed,saved.games[1].seed);
    assert.equal(saved.spent,0);assert.equal(saved.best,'v1');
    assert.equal(publicBatch(saved).pairs[0].report,undefined);
    const vote={action:'vote',id,pair:saved.pairs[0].id,choice:'left',note:'这句说得好'};
    q.command(vote);
    assert.throws(()=>q.command(vote),/已经投票/);
    const view=publicBatch(q.find(id));
    assert.equal(view.pairs[0].review.note,vote.note);
    assert.equal(view.pairs[0].report.choice,view.pairs[0].leftBase?'right':'left');
    q.command({id,action:'reject',version:'v1'});
    assert.equal(q.find(id).best,'v0');
    assert.throws(()=>q.command({id,action:'select',version:'v1'}),/不可用/);
  } finally {q.stop();await finished(q);store.close()}
});
test('立即停止阻止继续派单，离线批次不能借接口改成付费',async t=>{
  const {store,q}=fixture(t);
  try{
    const id=q.start(config);
    q.command({id,action:'stop'});
    await finished(q);
    assert.equal(q.find(id).status,'stopped');
    assert.ok(q.find(id).games.length<2);
    assert.equal(q.find(id).charges.length,0);
  }finally{store.close()}
});
test('只接收本机同源修改，离线禁止付费，保存测试配置不暴露密钥',async t=>{
  const dir=temp(t);
  const service=await serve({port:0,dir,arena});
  try{
    const send=(name,body,origin=service.origin)=>fetch(service.origin+'/api/'+name,{method:'POST',
      headers:{'Content-Type':'application/json','X-Lab-Action':'1',Origin:origin},body:JSON.stringify(body)});
    const secret='fake-test-do-not-use';
    const data={name:'本地自测',url:'https://example.invalid/v1/chat/completions',model:'mock',apiKey:secret};
    assert.equal((await send('provider',data,'https://wrong.invalid')).status,403);
    const response=await send('provider',data);
    assert.equal(response.status,200);
    const profile=await response.json();
    assert.ok(profile.hasKey);
    assert.ok(!JSON.stringify(profile).includes(secret));
    const state=await (await fetch(service.origin+'/api/state')).text();
    assert.ok(!state.includes(secret));
    assert.equal((await send('test',{id:profile.id,budget:10,confirm:true})).status,400);
    assert.equal((await send('start',{...config,mode:'live',confirm:true})).status,400);
    assert.equal((await fetch(service.origin+'/providers.key')).status,404);
    assert.equal((await send('remove',{id:profile.id})).status,200);
  }finally{await service.close()}
});
