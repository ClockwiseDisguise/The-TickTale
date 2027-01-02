import { type CharacterRegistry, baseSetupComposition, canReserveMinion } from '@ticktale/core';
import { inspectPreparation, preparationChoices, prunePreparationChoices, type PreparationDraft } from './rules.js';
import type { StartConfigurationDto } from '../index.js';

export type Card = Omit<StartConfigurationDto['rolePresets'][number], 'seat'>;
export type PoolMode = { baby?: boolean; reserve?: boolean };
type Slot = 'demon' | 'puppet' | 'minion' | 'free';

export function createPoolRules(registry: CharacterRegistry) {
  const changesBag=(id:string)=>!!registry.get(id)?.setup?.noStartingDemon || affectsOutsiders(id)!==undefined;
  const isGood=(id:string)=>['townsfolk','outsider'].includes(registry.get(id)?.team??'');
  const isMinion = (role: string) => registry.get(role)?.team === 'minion';
  const isDemon = (role: string) => registry.get(role)?.team === 'demon';
  const affectsOutsiders = (role: string) => registry.get(role)?.setup?.outsiderDelta;

  // Each pattern describes only the constraints, without assigning any individual player.
  function seatPatterns(cards: Card[]) {
    const typhon = cards.some(c => c.role === 'lordoftyphon');
    const puppet = cards.some(c => c.role === 'marionette');
    const n = cards.length;
    const minions = cards.filter(c => isMinion(c.role)).length;
    const slot = (c:Card):Slot => isDemon(c.role) ? 'demon' : c.role === 'marionette' ? 'puppet'
      : typhon && isMinion(c.role) ? 'minion' : 'free';
    const patterns: Slot[][] = [];
    if ((typhon || puppet) && cards.filter(c => isDemon(c.role)).length === 1 && n >= 3) {
      // For Typhon, any split with at least one Minion on either side is legal.
      const splits = typhon ? Array.from({length:minions-1},(_,k)=>k+1) : [0];
      for (let d=0; d<n; d++) for (const left of splits) for (const side of puppet ? [-1,1] : [0]) {
        const row = Array<Slot>(n).fill('free');
        row[d] = 'demon';
        if (typhon) for(let i=-left;i<=minions-left;i++) if(i) row[(d+i+n)%n]='minion';
        if (puppet) row[(d+side+n)%n]='puppet';
        patterns.push(row);
      }
    }
    return {patterns,slot,typhon,puppet};
  }

  function inspectPool(source: Pick<PreparationDraft, 'seatCount'|'script'|'times'>, cards: Card[], fabled?: string[], mode:PoolMode={}) {
    const has=(role:string)=>cards.some(c=>c.role===role);
    const baby=!!mode.baby && !!source.script?.roles.includes('lil-monsta');
    const summons=has('summoner') || cards.some(c=>c.choices?.ability==='summoner');
    const reserve=!!mode.reserve && (baby||summons);
    const hermit=has('hermit') && !!source.script?.roles.includes('drunk');
    const collective=has('xizi');
    const {patterns,slot,typhon,puppet}=seatPatterns(cards);
    const base=baseSetupComposition(source.seatCount);
    const minions = (base?.minion ?? 0) + (registry.get('lordoftyphon')?.setup?.minionDelta ?? 1);
    const spareCount = typhon ? minions : Number(puppet);
    const draft: PreparationDraft = { seatCount: source.seatCount, script: source.script, times: source.times,
      rolePresets: cards.map((card,index) => ({...(card.role==='marionette' || card.role==='lordoftyphon'?{role:card.role}:card), seat:index+1})) };
    if(reserve)draft.reservedMinion='marionette';
    prunePreparationChoices(draft, registry);
    const canReserve=(baby||summons) && !!source.script && canReserveMinion(source.script,source.seatCount,draft.rolePresets,registry,'marionette');
    // 不把选牌顺序当作座号。只有唯一一个合法认知身份时，直接在牌池中补齐。
    if (cards.length === draft.seatCount) for (const preset of preparationChoices(draft, registry)) {
      if (preset.role === 'marionette') continue;
      const choice = preset.requirements.find(req => req.id === 'disguise' && !req.optional && !req.value);
      if (choice?.candidates.length === 1) {
        const card = draft.rolePresets[preset.seat - 1]!;
        card.choices = {...card.choices, disguise:choice.candidates[0]!};
      }
    }
    const used = new Set(draft.rolePresets.flatMap(p=>[p.role,p.choices?.disguise]));
    const candidates=source.script?.roles.filter(id=>registry.get(id)?.team==='townsfolk' && !used.has(id))??[];
    const requested=cards.find(c=>c.role==='hermit')?.choices?.disguise;
    const hermitFace=hermit && requested && candidates.includes(requested)?requested:undefined;
    if(hermitFace)used.add(hermitFace);
    // 堤丰局所有爪牙共用一组善良牌，提线木偶占其中一张。
    const extras = (source.script?.roles ?? []).filter(id=>{
      const role=registry.get(id);
      return !used.has(id) && !(id==='hermit' && source.script?.roles.includes('drunk')) && (role?.team==='townsfolk' || typhon && role?.team==='outsider') && !role.setup?.virtual
        && !role.setup?.requirements?.some(item=>item.id==='disguise');
    });
    const seats = Array.from({length: draft.seatCount}, (_,i) => i + 1);
    const full = cards.length===draft.seatCount;
    // Validate a real legal circle. Selection order in the editor carries no seating information.
    const order = cards.map((_,i)=>i);
    if(full && patterns[0]) {
      const remaining=[...order];
      patterns[0].forEach((kind,i)=>{
        const position=remaining.findIndex(index=>slot(cards[index]!)===kind);
        order[i]=remaining.splice(position,1)[0]!;
      });
    }
    function evaluate(disguise?: string) {
      const rolePresets = order.map((index,i) => {
        const card=draft.rolePresets[index]!;
        return { ...card, seat:i+1, ...(card.role==='marionette' && disguise ? {choices:{disguise}} : {}) };
      });
      return inspectPreparation({...draft,rolePresets}, seats, registry, fabled, true);
    }
    const options = puppet && full ? extras.map(id=>({id,check:evaluate(id)})) : [];
    const possible = options.filter(o=>o.check.readiness.canStart && !o.check.pendingChoices?.length);
    const sourceRole=typhon?'lordoftyphon':'marionette';
    const values=cards.find(c=>c.role===sourceRole)?.choices;
    const selectedSpares=Array.from(new Set(Array.from({length:spareCount},(_,i)=>values?.[i?'spare'+i:'spare'])
      .filter((v):v is string=>!!v && extras.includes(v))));
    const spare = puppet ? selectedSpares.find(id=>possible.some(o=>o.id===id)) ?? selectedSpares[0] : undefined;
    const result = options.find(o=>o.id===spare)?.check ?? possible[0]?.check ?? options[0]?.check ?? evaluate();
    const rolePresets=cards.map((_,i)=> {
      const p = result.rolePresets[order.indexOf(i)]!;
      if(p.role==='hermit' && hermit) return {...p,seat:i+1,choices:hermitFace?{disguise:hermitFace} as Record<string,string>:undefined,
        requirements:[{id:'disguise',prompt:'隐士认知镇民',candidates,value:hermitFace,optional:false}]};
      return p.role==='marionette' ? {...p,seat:i+1,choices:undefined,outsiderAdjustment:undefined,
        outsiderAdjustmentOptions:undefined,requirements:[]} : {...p,seat:i+1};
    });
    const resolved = rolePresets.map(({role, choices, outsiderAdjustment}) => ({
      role, ...(role===sourceRole && selectedSpares.length ? {choices:Object.fromEntries(selectedSpares.map((v,i)=>[i?'spare'+i:'spare',v]))}
        : choices ? {choices} : {}), ...(outsiderAdjustment !== undefined ? {outsiderAdjustment} : {}),
    }));
    const distribution = result.distribution!;
    const freeOutsiders=!!cards.find(c=>affectsOutsiders(c.choices?.ability??c.role)==='any');
    const invalidVirtual=baby && (summons || has('atheist') || cards.some(c=>isDemon(c.role)));
    const implicitBaby=full && !baby && !summons && !has('atheist') && !cards.some(c=>isDemon(c.role));
    const freeCount=source.seatCount;
    if(base && (freeOutsiders||has('legion')||baby)) {
      const legion=cards.filter(c=>c.role==='legion').length;
      const m=has('atheist')||has('kazali')||legion?0:typhon?minions:base.minion+Number(baby)-Number(reserve);
      const d=has('atheist')||baby||summons?0:legion||1;
      const good=Math.max(0,freeCount-m-d);
      const outsider=Math.min(good,distribution.current.outsider);
      if(freeOutsiders||legion)distribution.target={minion:m,demon:d,outsider,townsfolk:good-outsider};
      else if(distribution.target)distribution.target={...distribution.target,minion:m,demon:d,townsfolk:Math.max(0,good-distribution.target.outsider)};
    }
    const dependencies=Array.from(new Set(cards.flatMap(c=>[...(registry.get(c.role)?.setup?.extraRoles??[]),
      ...(c.role==='marionette' && spare==='huntsman'?['damsel']:[]) ])));
    const absent=has('kazali')?[]:dependencies.filter(id=>!has(id));
    // 堤丰改变左右人数时，补入的牌可能成为真实身份，需保留其依赖角色。
    const fixedGood=new Set([...dependencies,...selectedSpares.flatMap(id=>registry.get(id)?.setup?.extraRoles??[])]);
    const collision = rolePresets.filter(c=>['drunk','hermit'].includes(c.role) && c.choices?.disguise).map(c=>c.choices!.disguise);
    return { ...result, freeOutsiders, collective, absent, dependencies, fixedGood, reserve, canReserve, summons, baby, invalidVirtual, implicitBaby, rolePresets, resolved, extras, spareCount, typhon, puppet, spare, selectedSpares, sourceRole,
      valid: !invalidVirtual && !implicitBaby && (!reserve||canReserve) && !absent.length &&
        (!hermit||!!hermitFace) && new Set(collision).size===collision.length && result.readiness.canStart && !result.pendingChoices?.length && selectedSpares.length===spareCount &&
      (!puppet || possible.some(o=>o.id===spare)) && (!(typhon||puppet) || !!patterns.length) && cards.every(c => source.script?.roles.includes(c.role) && !registry.get(c.role)?.setup?.virtual) };
  }

  /** 校验实际座次、配比、认知身份和动态调整，并核对每个人已经看到的牌。 */
  function resolveCircle(source:Pick<PreparationDraft,'seatCount'|'script'|'times'>, cards:Card[], fabled?:string[]) {
    const rolePresets=cards.map(({role,choices,outsiderAdjustment},i)=>({role,seat:i+1,choices:role==='hermit'?undefined:choices,outsiderAdjustment}));
    const check=inspectPreparation({...source,rolePresets},rolePresets.map(p=>p.seat),registry,fabled,true);
    if(!check.readiness.canStart || check.pendingChoices?.length) return;
    return check.rolePresets.map(({role,choices,outsiderAdjustment},i):Card=>({
      role,...(role==='hermit' && cards[i]?.choices?{choices:cards[i].choices}:choices ? {choices}:{}),...(outsiderAdjustment!==undefined?{outsiderAdjustment}:{}),
    }));
  }
  return { inspectPool, seatPatterns, resolveCircle, changesBag, isGood, affectsOutsiders };
}
