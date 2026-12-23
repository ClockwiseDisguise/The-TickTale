import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { check, id, positive, ledger, LabError } from './store.mjs';
import { original, draft, propose, focuses, digest } from './variants.mjs';
import { assess, judge, judgeCases } from './evaluation.mjs';

const choices = ['left','right','tie','both_bad','unknown'];
const flip = x => x==='left'?'right':x==='right'?'left':x;
const running = ['running','paused','stopping'];
const outcome = (choice,leftBase) => ['left','right'].includes(choice)
  ? ((choice==='left')===leftBase?'base':'candidate') : choice;
const note = (batch,text) => batch.log.unshift({at:Date.now(),text});
const shrink = value => typeof value==='string'?value.trim().slice(0,150):'';

export function publicBatch(row) {
  if (!row) return null;
  const {charges,...data}=row;
  return {...data, calls:charges.length, pairs:row.pairs.map(pair=>{
    const {leftBase,report,review,reverse,...fields}=pair;
    const leftId=leftBase?pair.baseGame:pair.candidateGame;
    const rightId=leftBase?pair.candidateGame:pair.baseGame;
    return {...fields,leftId,rightId,ready:!!report,review,
      ...(review&&{leftBase,report,reverse})};
  })};
}
export function createScheduler({store,providers,notify,arena,probes,allowNetwork=false,pace=16,revision='local'}) {
  let active=null;
  const save = batch => {store.save('batch',batch);notify()};
  const find = key => {
    const b=active?.batch.id===key?active.batch:store.find('batch',key);
    check(b,'找不到批次');
    return b;
  };
  function start(data) {
    check(!active,'已有批次正在运行，请先暂停并结束该批次');
    check(['offline','live'].includes(data.mode),'请选择执行模式');
    const live=data.mode==='live';
    const maxGames=positive(data.maxGames,40);
    check(maxGames%2===0,'成对对照需要偶数局');
    check(data.focus==='auto'||Object.hasOwn(focuses,data.focus),'请选择实验方向');
    const budget=positive(data.budget,1000000);
    if(live) check(allowNetwork && data.confirm===true,'真实调用尚未授权');
    const account = live?providers.list().find(p=>p.id===data.profile):null;
    if (live) {
      check(account?.hasKey && account.inputPrice>0 && account.outputPrice>0,'请选择已配置密钥和单价的接口');
      check(shrink(data.judgeModel),'请指定反重力评委模型');
      check(data.subscription===true,'请确认 CLI 不会产生未封顶的额外费用');
    }
    const reference=store.list('sample').filter(s=>s.accepted&&!s.excluded&&s.group==='development');
    const parent=data.from?find(data.from):null;
    check(!parent?.invalidated,'原批次参考样本已变化，请从项目基线开始');
    const baseline=parent?.versions.find(v=>v.id===parent.best)??original;
    const b={id:id(),seq:(store.list('batch')[0]?.seq??0)+1,created:Date.now(),revision,
      name:shrink(data.name)||'八人暗流涌动',focus:data.focus,goal:shrink(data.goal),mode:data.mode,
      budget,maxGames,reserved:0,spent:0,charges:[],status:'running',reason:'',log:[],games:[],pairs:[],
      versions:[{...baseline,id:'v0',parent:undefined}],best:'v0',trials:[],pinned:[],sampleIds:reference.map(s=>s.id),
      source:parent?{id:parent.id,version:parent.best}:null,
      seed:data.seed==null?randomInt(1,99999999):positive(data.seed,99999999),
      profile:account?.id,model:account?.model,judgeModel:shrink(data.judgeModel),
      cli:{agy:0,codex:0},deadline:Date.now()+positive(data.minutes??120,1440)*60000};
    note(b,live?'真实对照 · 已授权本批':'离线脚本对照 · 不连接外部服务');
    const controller=new AbortController();
    active={batch:b,controller};
    save(b);
    void run(b,controller,reference);
    return b.id;
  }

  async function run(b,controller,reference) {
    const signal=controller.signal;
    const timeout=setTimeout(()=>controller.abort(new LabError('到达批次截止时间')),Math.max(1,b.deadline-Date.now()));
    const live=b.mode==='live';
    let noGain=0;
    const checkpoint=async()=>{
      signal.throwIfAborted();
      while(b.status==='paused') await delay(100,undefined,{signal});
      signal.throwIfAborted();
      check(!b.blocked,'存在费用待核实，已停止新请求');
    };
    const money=ledger(b,()=>save(b),()=>!signal.aborted && b.status==='running'&&!b.blocked);
    function gatewayForTask(){
      if(!live)return;
      const gateway=providers.gateway(b.profile,money);
      return {model:gateway.model,fetch:async(url,init)=>{
        await checkpoint();
        return gateway.fetch(url,{...init,signal:init.signal?AbortSignal.any([init.signal,signal]):signal});
      }};
    }
    async function screen(base,candidate,seed) {
      if(!probes) return true;
      note(b,'同局面短测 · '+candidate.id.toUpperCase()+' 与 '+base.id.toUpperCase());
      save(b);
      const cases=await probes({seed,base,candidate,signal,checkpoint,live:gatewayForTask(),
        references:reference.map(s=>s.events)});
      check(cases.length===6,'短测未完成');
      const changed=cases.filter(t=>JSON.stringify(t.a.map(r=>r.text))!==JSON.stringify(t.b.map(r=>r.text))).length;
      const trial={version:candidate.id,cases,changed,pass:true};
      b.trials.push(trial);
      await checkpoint();
      if(live) {
        const mask=cases.map(()=>!!randomInt(2));
        const panels=cases.map(({prefix,a,b},i)=>({prefix,left:mask[i]?a:b,right:mask[i]?b:a}));
        b.cli.agy++;save(b);
        const response=await judgeCases(panels,{signal,model:b.judgeModel,allowNetwork});
        trial.votes=response.choices.map((r,i)=>({winner:outcome(r.choice,mask[i]),reason:r.reason}));
        trial.usage=response.usage;
        trial.pass=trial.votes.filter(r=>r.winner==='candidate').length>=4 && trial.votes.filter(r=>r.winner==='base').length<=1;
      }
      note(b,live?(trial.pass?'短测通过':'短测未通过，未启动整局'):'6 道短测 · '+changed+' 道回答变化，继续演练');
      save(b);
      return trial.pass;
    }
    async function play(plan,version,gameId) {
      await checkpoint();
      check(b.games.length<b.maxGames,'已达到开局上限');
      const game={id:gameId,number:b.games.length+1,pair:plan.number,version:version.id,status:'running',seed:plan.seed,events:[],day:0};
      b.games.push(game);
      note(b,'第 '+game.number+' 局开始 · '+version.id.toUpperCase());
      save(b);
      let last=0,seen=0;
      const result=await arena({
        seed:plan.seed,variant:version,signal,live:gatewayForTask(),
        onEvent(event){
          if(signal.aborted) return;
          game.events.push(event);
          game.day=event.day;
          if(Date.now()-last>180){save(b);last=Date.now()}
        },
        checkpoint:async()=>{
          await checkpoint();
          if(!live && game.events.length>seen && pace) {
            seen=game.events.length;
            await delay(pace,undefined,{signal});
          }
        }
      });
      await checkpoint();
      game.requests=result.transmissions;
      game.reason=result.reason;
      check(result.reason==='outcome','本局未完成 · '+String(result.reason).slice(0,60));
      game.status='completed';
      game.day=result.day;
      note(b,'第 '+game.number+' 局完成 · '+game.events.filter(e=>e.kind==='speech').length+' 条公聊');
      save(b);
      return game.events;
    }
    try {
      while(b.games.length+2<=b.maxGames) {
        await checkpoint();
        const base=b.versions.find(v=>v.id===b.best);
        let candidate;
        if(live) {
          b.cli.codex++;
          note(b,'Codex 正在生成受限策略候选');save(b);
          candidate=await propose(b,base,signal);
        } else candidate=draft(b,base);
        await checkpoint();
        const number=b.pairs.length+1;
        const p={id:id(),number,seed:b.seed+number-1,base:base.id,candidate,baseGame:id(),candidateGame:id(),leftBase:!!randomInt(2)};
        b.versions.push(candidate);
        if(!await screen(base,candidate,p.seed)){
          candidate.rejected=true;
          b.reason='短测未达门槛，未启动下一组';
          break;
        }
        await checkpoint();
        b.pairs.push(p);
        note(b,'第 '+number+' 组 · '+focuses[candidate.focus][0]+' · 种子 '+p.seed);save(b);
        let a,c;
        if(number%2===1){
          a=await play(p,base,p.baseGame);
          c=await play(p,candidate,p.candidateGame);
        } else {
          c=await play(p,candidate,p.candidateGame);
          a=await play(p,base,p.baseGame);
        }
        await checkpoint();
        const [left,right]=p.leftBase?[a,c]:[c,a];
        note(b,live?'反重力正在独立盲评并交换位置复核':'离线规则正在对比实际送达的发言');save(b);
        const evaluate=async(l,r)=>{
          if(!live) return assess(l,r,reference);
          await checkpoint();
          b.cli.agy++;save(b);
          const stats=assess(l,r,reference);
          return {...stats,...await judge(l,r,{signal,model:b.judgeModel,allowNetwork})};
        };
        const report=await evaluate(left,right);
        const reverse=await evaluate(right,left);
        await checkpoint();
        p.reverse=reverse.choice;
        p.consistent=choices.includes(report.choice)&&flip(report.choice)===reverse.choice;
        p.report=report;
        p.winner=p.consistent?outcome(report.choice,p.leftBase):'unknown';
        if (p.winner==='candidate' && !b.freeze && !b.invalidated) {
          b.best=candidate.id;
          noGain=0;
        } else noGain++;
        p.hash=digest([b.revision,p.base,candidate,a,c,report,reverse.choice]);
        note(b,'第 '+number+' 组对照完成 · '+(p.consistent?'可人工盲选':'换边不一致，未晋级'));
        save(b);
        if (b.drain || noGain>=2 || b.invalidated) {
          b.reason=b.invalidated?'参考样本已变化':b.drain?'按要求跑完本组':'连续两组未提升';
          break;
        }
      }
      b.status='completed';
      b.reason||='已达到设定局数';
    } catch(error) {
      const e=signal.aborted?signal.reason:error;
      b.status=signal.aborted?'stopped':'failed';
      b.reason=e instanceof LabError?e.message:'执行器未能完成本组，请检查依赖、接口和评委配置';
      for(const game of b.games) if(game.status==='running')game.status=b.status;
    } finally {
      clearTimeout(timeout);
      b.ended=Date.now(); note(b,b.reason);
      active=null;
      save(b);
    }
  }
  function command(data) {
    const b=find(data.id);
    const action=data.action;
    if (['pause','resume','stop','drain','limits','focus'].includes(action)) {
      check(active?.batch===b && ['running','paused'].includes(b.status),'本批已结束');
      if(action==='stop') {
        b.status='stopping';
        active.controller.abort(new LabError('已由你停止'));
      } else if(action==='limits') {
        const budget=positive(data.budget,1000000), games=positive(data.maxGames,40);
        check(games%2===0 && games>=b.pairs.length*2 && budget>=b.spent+b.reserved,'限额不足以覆盖当前组及费用预留');
        note(b,'调整限额 · '+b.maxGames+' → '+games+' 局，¥'+b.budget/100+' → ¥'+budget/100);
        b.budget=budget;b.maxGames=games;
      } else if(action==='focus') {
        check(data.focus==='auto'||Object.hasOwn(focuses,data.focus),'无效方向');
        b.focus=data.focus;
        b.goal=shrink(data.goal);
        note(b,'已修改下一轮研究方向');
      } else {
        b.status=action==='pause'?'paused':'running';
        if(action==='drain') b.drain=true;
        note(b,action==='pause'?'已暂停派单':action==='resume'?'继续运行':'跑完本组后停止');
      }
    } else if(action==='vote') {
      const p=b.pairs.find(p=>p.id===data.pair);
      check(p?.report && !p.review && choices.includes(data.choice),'该组未就绪或已经投票');
      p.review={at:Date.now(),choice:data.choice,note:shrink(data.note),winner:outcome(data.choice,p.leftBase)};
      note(b,'第 '+p.number+' 组已完成人工盲选');
    } else if(action==='pin') {
      const g=b.games.find(g=>g.id===data.game);
      check(Number.isInteger(data.index)&&g?.events[data.index],'无法标注此事件');
      const idx=b.pinned.findIndex(p=>p.game===data.game && p.index===data.index);
      if(idx>=0)b.pinned.splice(idx,1);
      else b.pinned.push({game:data.game,index:data.index,note:shrink(data.note)});
    } else if(action==='freeze') {
      b.freeze=!!data.value;
      note(b,b.freeze?'冻结当前最佳版本':'解除冻结');
    } else if(action==='select'||action==='reject') {
      check(!running.includes(b.status),'请先结束本批再更换版本');
      const v=b.versions.find(v=>v.id===data.version);
      check(v&&!v.rejected&&(!v.level || b.pairs.some(p=>p.candidate.id===v.id&&p.report)||v===b.versions[0]),'不可用的版本');
      if(action==='reject'){
        check(v.id!=='v0','不能否决初始版本');
        const dropped=new Set([v.id]);
        for(const item of b.versions)if(dropped.has(item.id)||dropped.has(item.parent)){dropped.add(item.id);item.rejected=true}
        if(dropped.has(b.best))b.best='v0';
      } else b.best=v.id;
      note(b,(action==='select'?'选为实验基线 ':'已否决版本及其后续 ')+v.id);
    } else check(false,'未知控制指令');
    save(b);
  }
  return {start,command,find,get active(){return active?.batch},stop(){active?.controller.abort(new LabError('控制台服务关闭'))}};
}
