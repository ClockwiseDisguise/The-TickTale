import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Minus, Plus, Search, X } from 'lucide-react';
import { MotionTabs } from '../../../shared/motion';
import { Modal } from '../../../shared/ui/Modal';
import { roleById, CATEGORY_NAMES, type Category } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked, type StorytellerSnapshot } from '../model';
import { AbilityLibrary } from '../selection/AbilityLibrary';
import { AllocationCounts } from '../preparation/SetupFeedback';
import { OutsiderAdjustmentPills } from '../preparation/OutsiderAdjustmentPills';
import { inspectPool, affectsOutsiders, changesBag, type Card } from '../preparation/poolRules';
import './draw-pool.css';

const nameOf = (id:string) => roleById(id)?.name ?? id;
const categoryOf = (id:string) => roleById(id)?.category;
const number = (n:number) => n > 0 ? '+' + n : String(n);
export function DrawPool({snapshot}: {snapshot: StorytellerSnapshot}) {
  const live = useLive()!;
  const draft = live.state.liveDraft!;
  const script = draft.script!;
  const total = draft.seatCount;
  const roles = script.roles;
  const id = useId();
  const [tab, setTab] = useState<'cards'|'settings'>('cards');
  const [query,search]=useState('');
  const [warning, warn] = useState('');
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(()=>{
    const title = root.current?.closest('dialog')?.querySelector('h2');
    if (title) { title.tabIndex=-1; title.focus({preventScroll:true}); }
  },[]);
  const cards = useMemo(() => live.poolCards ?? [], [live.poolCards]);
  const evaluate = (list: Card[]) => inspectPool(draft,list,live.state.snapshot.room.extras?.fabled,live.poolMode);
  const pool = useMemo(() => evaluate(cards), [cards, draft, live.poolMode, live.state.snapshot.room.extras?.fabled]);
  const selected = cards.map(c => c.role);
  const legion = selected.filter(role => role === 'legion').length;
  const majority = Math.floor(total / 2) + 1;
  const counts = pool.distribution!;
  const questions = pool.rolePresets.flatMap(p => p.requirements.map(req => ({
    ...req, role:p.role, seat:p.seat, ability:req.id==='ability',
    candidates:req.candidates.filter(id => req.id !== 'ability' || changesBag(id)),
  }))).filter(q => !q.optional || q.candidates.length).sort((a,b) =>
    Number(!!a.optional)-Number(!!b.optional));
  const missing = questions.filter(q => !q.value && !q.optional);
  const missingCards = pool.spareCount-pool.selectedSpares.length;
  const pending = missing.length + Number(missingCards>0) + pool.absent.length;
  const spareLabel = pool.typhon?'善良牌':'镇民牌';
  const adjustments = pool.rolePresets.flatMap(p => p.outsiderAdjustmentOptions?.length
    ? [{seat:p.seat, options:p.outsiderAdjustmentOptions, value:p.outsiderAdjustment}] : []);
  const fixed = pool.rolePresets.flatMap(p => {
    const delta = affectsOutsiders(p.choices?.ability ?? p.role);
    return typeof delta === 'number' ? [{role:p.role,delta}] : [];
  });
  function resetMessage() { warn(''); }
  function commit(next: Card[]) {
    resetMessage();
    // Invalid choices disappear when a formerly eligible disguise enters play.
    const checked = evaluate(next);
    const lost = next.find((card,i) => card.choices?.disguise && !checked.resolved[i]?.choices?.disguise);
    if (lost?.choices?.disguise) warn(nameOf(lost.choices.disguise)+'已在场，请为'+nameOf(lost.role)+'重选认知身份。');
    if(checked.spareCount && next.some(c=>c.role===checked.sourceRole && c.choices?.spare) && !checked.selectedSpares.length)
      warn('原补牌已被占用，请重新补牌。');
    live.savePool(next.map((card,i) => {
      const resolved = checked.resolved[i]!;
      return {role:card.role, ...(resolved.choices ? {choices:resolved.choices} : {}),
        ...(card.outsiderAdjustment !== undefined && checked.rolePresets[i]?.outsiderAdjustmentOptions?.includes(card.outsiderAdjustment)
          ? {outsiderAdjustment:card.outsiderAdjustment} : {})};
    }));
  }
  // 先挑爪牙再挑恶魔时，保留堤丰或小怪宝带来的额外名额。
  const canAddMinion = !pool.baby && !selected.some(role => categoryOf(role) === 'demon')
    && roles.some(role => role === 'lordoftyphon' || role === 'lil-monsta');
  function pick(id:string) {
    resetMessage();
    if(id==='lil-monsta'){
      if(!pool.baby && (pool.summons || selected.includes('atheist') || legion)){
        warn('请先移除无起始恶魔或整体替换配比的角色。');return;
      }
      live.setPoolMode({baby:!pool.baby,reserve:false});
      if(!pool.baby)commit(cards.filter(c=>categoryOf(c.role)!=='demon'));
      return;
    }
    if(categoryOf(id)==='demon' && pool.baby) live.setPoolMode({});
    if(id==='marionette'&&(pool.baby||pool.summons)&&!selected.includes(id)){
      if(!pool.canReserve&&!pool.reserve){warn('预留木偶需要空余的爪牙名额。');return;}
      live.setPoolMode({...live.poolMode,reserve:!pool.reserve});return;
    }
    if (selected.includes(id)) { commit(cards.filter(c => c.role !== id)); return; }
    if (id === 'legion') {
      const others = cards.filter(c => ['townsfolk','outsider'].includes(categoryOf(c.role) ?? ''));
      if (others.length > total - majority || others.length !== cards.length) {
        warn('军团至少需要 ' + majority + ' 张。请先取消其他恶魔和爪牙，最多保留 ' + (total-majority) + ' 张善良角色牌。'); return;
      }
      commit([...others, ...Array.from({length:majority},()=>({role:id}))]); return;
    }
    const category = categoryOf(id);
    if (legion && (category === 'demon' || category === 'minion')) {
      warn('军团局不放入其他恶魔或爪牙。点军团牌可取消。'); return;
    }
    const same = cards.filter(c => categoryOf(c.role)===category);
    if (category && (category==='demon' || (category==='minion' && counts.target?.minion===1 && !canAddMinion)
        || (!pool.freeOutsiders && !legion && (category==='outsider'||category==='townsfolk') && counts.target?.[category]===1 && cards.length===total)) && same.length===1) {
      commit(cards.map(c=>c===same[0]?{role:id}:c));return;
    }
    if (cards.length >= total) {warn('已选满 ' +total+' 张。先点一张已选的牌取消，再换牌。');return;}
    commit([...cards,{role:id}]);
  }
  function choose(active:typeof questions[number],id?:string) {
    commit(cards.map((c,i) => {
      if (i+1!==active.seat) return c;
      const choices = {...c.choices};
      if (id) choices[active.id]=id;
      else delete choices[active.id];
      return {...c,choices};
    }));
  }
  function toggleSpare(role:string) {
    const previous=pool.selectedSpares;
    const list=previous.includes(role)?previous.filter(v=>v!==role):[...previous,role];
    if(list.length>pool.spareCount && pool.spareCount>1) {warn('已补齐 '+pool.spareCount+' 张。点已选的牌可取消。');return;}
    const choices=Object.fromEntries(list.slice(-pool.spareCount).map((v,i)=>[i?'spare'+i:'spare',v]));
    commit(cards.map(c=>c.role===pool.sourceRole?{...c,choices}:c));
  }
  const target=counts.target;
  const categories=Object.keys(CATEGORY_NAMES) as Category[];
  const excess=target && categories.find(k=>counts.current[k]>target[k]);
  const lack=target && categories.find(k=>counts.current[k]<target[k]);
  const repeated=['legion','villageidiot','xizi'].filter(id=>selected.includes(id));
  const notices=[
    {id:'bountyhunter',text:selected.includes('atheist')?'全善局无需指定邪恶镇民。':pool.collective?'发牌时保留一名邪恶镇民。':'入夜时指定一名真实镇民转为邪恶。'},
    {id:'kazali',text:'初始只发善良牌与卡扎力。入夜后指派爪牙，补发变更身份。'},
    {id:'atheist',text:'全员善良。可自由安排镇民和外来者。'},
    {id:'summoner',text:'不发恶魔牌。召唤成功后再确定预留的木偶。'},
    {id:'lil-monsta',text:'不占座位，多发一张爪牙牌。首夜决定照看者。'},
    {id:'xaan',text:'外来者人数不限，剩余善良席位由镇民补齐。'},
  ].filter(n=>n.id==='lil-monsta'?pool.baby:selected.includes(n.id) && (n.id!=='hermit'||roles.includes('drunk')));
  const hasSettings = !!(questions.length || repeated.length || pool.spareCount || notices.length || pool.dependencies.length || fixed.length);
  const changeCopies=(role:string,amount:number)=>{
    if(amount>0)commit([...cards,{role}]);
    else commit(cards.filter((_,i)=>i!==selected.lastIndexOf(role)));
  };
  const settings = tab==='settings';
  const full=selected.length===total;
  const problem=pool.setupIssues?.find(x=>x.code==='setup-interaction-conflict');
  const vacant=missing.find(q=>!q.candidates.length);
  const dependency=pool.absent[0];
  const correction= (pool.invalidVirtual?'小怪宝不能和当前恶魔或召唤师同时开局。':'')
    || (pool.reserve&&!pool.canReserve?'预留木偶占一个爪牙名额，请减少一名爪牙。':'')
    || (pool.implicitBaby && counts.current.minion===2?'无恶魔且有两名爪牙，请启用小怪宝或调整选牌。':'')
    || (dependency?(dependency==='king'?'唱诗男孩需要国王':'巡山人需要落难少女')+(full?'，请先取消一张牌。':'，请补入。'):'')
    || (pool.setupIssues?.some(i=>i.code==='conflicting-setup-rules')?'当前角色的配比规则互斥，请移除冲突角色。':'')
    || (vacant ? nameOf(vacant.role)+'没有可用的认知身份，请换一张在场牌。':'')
    || (pool.extras.length<pool.spareCount ? '请留出 '+pool.spareCount+' 张未使用的'+spareLabel+'。' : '')
    || (problem?.message ?? '')
    || (!full && canAddMinion && excess==='minion' ? '请选能增加爪牙名额的恶魔，或取消多余的爪牙。' : '')
    || (!legion && excess && target && !pool.valid ? (pool.typhon && lack==='minion' ? '堤丰之首需要 '+pool.spareCount+' 名爪牙，请把一张善良牌换成爪牙。'
      : full && lack ? '请把 '+Math.min(counts.current[excess]-target[excess],target[lack]-counts.current[lack])+' 张'+CATEGORY_NAMES[excess]+'换成'+CATEGORY_NAMES[lack]+'。'
      : CATEGORY_NAMES[excess]+'多选了 '+(counts.current[excess]-target[excess])+' 张，请取消多余的牌。'):'')
    || (!full?'还需选择 '+(total-selected.length)+' 张角色牌。':'');
  const q=missing[0];
  const action=q?'请为'+nameOf(q.role)+'选择'+(['drunk','hermit'].includes(q.role)?'认知镇民':q.role==='wudaozhe'?'认知外来者':'认知恶魔')+'。'
    : missingCards?'还需补 '+missingCards+' 张'+spareLabel+'。':'';
  const note = warning || correction || action || (!pool.valid?'没有合法的发牌方式，请检查角色组合。':'');
  const needsSettings = !settings && ((!correction && pending>0) || (!!dependency&&!full));
  const available=roles.filter(id=>!query.trim()||nameOf(id).includes(query.trim())||id.includes(query.trim().toLowerCase()));
  const reserved=new Map(questions.filter(q=>!q.ability && q.value).map(q=>[q.value!, '已用于'+nameOf(q.role)+'认知'] as const));
  const spareCandidates=[...pool.extras,...[...reserved.keys()].filter(id=>categoryOf(id)==='townsfolk'||pool.typhon&&categoryOf(id)==='outsider')];
  function switchTab(next:'cards'|'settings') {
    if(next===tab) return;
    setTab(next);
    requestAnimationFrame(()=>{
      root.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus({preventScroll:true});
      if(next==='settings') root.current?.querySelector('[data-pending="true"]')?.scrollIntoView({block:'nearest'});
    });
  }
  return <Modal title="玩家随机抽牌" onClose={()=>live.setPoolOpen(false)} dismissible={!live.busy}
    footer={<>
      {settings
        ? <button type="button" className="button button--secondary" onClick={()=>switchTab('cards')}>返回选牌</button>
        : <button type="button" className="button button--secondary" disabled={!cards.length&&!pool.baby || live.busy} onClick={()=>{live.setPoolMode({});search('');commit([])}}>清空选择</button>}
      {needsSettings
        ? <button type="button" className="button button--primary" onClick={()=>switchTab('settings')}>去特殊设置</button>
        : <button type="button" className="button button--primary" disabled={!pool.valid || live.busy || remoteWriteBlocked(snapshot)}
            onClick={()=>live.passCards(pool.resolved)}>开始传阅（{selected.length}/{total}）</button>}
    </>}>
    <div ref={root} className="draw-pool pool-rules">
      <MotionTabs activeKey={tab} label="抽牌设置" className="game-tabs pool-tabs" style={{gridTemplateColumns:'repeat(2,minmax(0,1fr))'}}>
        {(['cards','settings'] as const).map(key=><button key={key} type="button" role="tab"
          id={id+'-tab-'+key} aria-controls={id+'-'+key} aria-selected={key===tab}
          className={key===tab?'is-active':''} onClick={()=>switchTab(key)}>
          {key==='cards'?'选择角色':'特殊设置'}
          {key==='settings' && pending>0 && <span className="pool-needed" aria-label={pending+' 项待设置'}>{pending}</span>}
        </button>)}
      </MotionTabs>
      <AllocationCounts snapshot={snapshot} pool={selected} target={counts.target} />
      <OutsiderAdjustmentPills items={adjustments} disabled={live.busy || remoteWriteBlocked(snapshot)}
        onApply={assignments=>{
          const values = new Map(assignments.map(({seat,value})=>[seat,value]));
          commit(cards.map((card,index)=>values.has(index+1) ? {...card, outsiderAdjustment:values.get(index+1)} : card));
        }} />
      <div className="pool-stage" id={id+'-cards'} role="tabpanel" aria-labelledby={id+'-tab-cards'} hidden={settings}>
        <label className="pool-find"><Search size={16}/><input type="search" placeholder="搜索角色" aria-label="搜索角色" value={query} onChange={e=>search(e.target.value)}/>
          {query && <button type="button" aria-label="清除搜索" onClick={()=>search('')}><X size={16}/></button>}</label>
        <AbilityLibrary script={roles} eligible={available} selected={[...selected,...(pool.baby?['lil-monsta']:[]),...(pool.reserve?['marionette']:[])]} onPick={pick} byCategory
          groupNote={title=>title===CATEGORY_NAMES.outsider && (pool.freeOutsiders || fixed.length)
            ? <span className="pool-effect">{pool.freeOutsiders?'人数可调':fixed.map(p=>nameOf(p.role)+' '+number(p.delta)).join('　')}</span>
            : title===CATEGORY_NAMES.minion && pool.typhon ? <span className="pool-effect">堤丰之首 +1</span> : null}
          marker={role => repeated.includes(role)?<b className="legion-n">×{selected.filter(s=>s===role).length}</b>:role==='marionette'&&pool.reserve?<b className="legion-n">预留</b>:undefined} />
      </div>
      <section id={id+'-settings'} role="tabpanel" aria-labelledby={id+'-tab-settings'} className="pool-options" hidden={!settings}>
        {pool.dependencies.map(dep=><div key={dep} className="pool-row" data-pending={!selected.includes(dep)}>
          <RoleIcon role={roleById(dep==='king'?'choirboy':'huntsman')} size={32}/><strong>{dep==='king'?'唱诗男孩':'巡山人'}</strong>
          <span className="pool-label">需要{nameOf(dep)}</span>{selected.includes(dep)?<Check size={16}/>:<button type="button" className="pool-later" disabled={full} onClick={()=>pick(dep)}>补入</button>}
        </div>)}
        {repeated.map(role=>{
          const count=selected.filter(id=>id===role).length;
          const min=role==='legion'?majority:1,max=role==='villageidiot'?3:total;
          return <div key={role} className="pool-copy"><div className="pool-row pool-adjust"><RoleIcon role={roleById(role)} size={32}/><strong>{nameOf(role)}</strong>
            <span className="pool-label">{role==='legion'?'至少 '+min+' 张':role==='villageidiot'?'最多 3 张':'数量'}</span>
            <div className="pool-stepper">
              <button className="icon-button" aria-label={'减少'+nameOf(role)} disabled={count<=min} onClick={()=>changeCopies(role,-1)}><Minus size={16}/></button>
              <strong>{count}</strong>
              <button className="icon-button" aria-label={'增加'+nameOf(role)} disabled={full||count>=max} onClick={()=>changeCopies(role,1)}><Plus size={16}/></button>
            </div></div>
            {role==='villageidiot' && count>1 && <p className="pool-explain">入夜后指定一名村夫醉酒。</p>}
            {role==='xizi' && <p className="pool-explain">发牌时，善良玩家都拿到戏子牌。</p>}
          </div>
        })}
        {(pool.summons||pool.baby) && <div className="pool-row"><RoleIcon role={roleById('marionette')} size={32}/><strong>提线木偶</strong>
          <span className="pool-label">{pool.reserve?'已预留':pool.canReserve?'可预留':'无空余爪牙名额'}</span>
          {(pool.reserve||pool.canReserve)&&<button type="button" className="pool-later" aria-pressed={pool.reserve} onClick={()=>pick('marionette')}>{pool.reserve?'取消预留':'预留'}</button>}</div>}
        {questions.map(q=>{
          const hint=q.ability?'选择配方':['drunk','hermit'].includes(q.role)?'认知镇民':q.role==='wudaozhe'?'认知外来者':'认知恶魔';
          const occupied=new Map<string,string>(pool.selectedSpares.map(v=>[v,'已用于补牌'] as const));
          for (const item of questions) if(item!==q && !item.ability && item.value)occupied.set(item.value,'已用于'+nameOf(item.role)+'认知');
          const eligible=q.candidates;
          return <section key={q.role+q.id} className="pool-item" data-pending={!q.optional && !q.value} aria-label={nameOf(q.role)}>
            <div className="pool-item-head">
              <RoleIcon role={roleById(q.role)} size={28}/>
              <strong>{nameOf(q.role)}</strong><span>{hint}</span>
              <div className="pool-hairline"/>
              {q.value && <span className="pool-chosen"><Check size={14}/>{nameOf(q.value)}</span>}
              {q.ability && <button type="button" className="pool-later" aria-pressed={!q.value} onClick={()=>choose(q)}>首夜再选</button>}
            </div>
            {q.role==='hermit'&&<p className="pool-explain">剧本含酒鬼，隐士会看到所选的镇民身份。</p>}
            <div className="pool-editor">
              {eligible.length ? <AbilityLibrary script={roles} eligible={eligible} selected={q.value?[q.value]:[]} byCategory
                unavailable={occupied} onPick={choice=>choose(q,choice===q.value?undefined:choice)}/>
                : <p role="status">暂无可用牌，请返回选牌调整角色。</p>}
            </div>
          </section>;
        })}
        {pool.spareCount>0 && <section className="pool-item" data-pending={!!missingCards} aria-label={nameOf(pool.sourceRole)}>
          <div className="pool-item-head">
            <RoleIcon role={roleById(pool.sourceRole)} size={28}/>
            <strong>{nameOf(pool.sourceRole)}</strong><span>补{spareLabel}</span><div className="pool-hairline"/>
            <span className="pool-chosen">{!missingCards && <Check size={14}/>}{pool.selectedSpares.length} / {pool.spareCount}</span>
          </div>
          <p className="pool-explain">{pool.typhon
            ? pool.puppet?'每名爪牙补一张善良牌，已包含提线木偶。入夜后再选定木偶。'
              :'每名爪牙补一张善良牌，入夜后再分配爪牙。'
            :'用一张镇民牌替换木偶牌，入夜后从恶魔邻座中选定木偶。'}</p>
          <div className="pool-editor">
            <AbilityLibrary script={roles} eligible={spareCandidates} selected={pool.selectedSpares} byCategory
              unavailable={reserved} onPick={toggleSpare}/>
          </div>
        </section>}
        {fixed.map(item=><div key={item.role} className="pool-row"><RoleIcon role={roleById(item.role)} size={30}/><strong>{nameOf(item.role)}</strong><span className="pool-label">外来者 {number(item.delta)} · 已计入</span></div>)}
        {notices.map(n=><div key={n.id} className="pool-opening-tip"><RoleIcon role={roleById(n.id)} size={27}/><div><strong>{nameOf(n.id)}</strong><p>{n.text}</p></div></div>)}
        {!hasSettings && <p className="pool-empty">当前所选角色无需特殊设置</p>}
      </section>
      <div className="pool-warning" role="status">{note && <><CircleAlert size={16}/>{note}</>}</div>
    </div>
  </Modal>;
}
