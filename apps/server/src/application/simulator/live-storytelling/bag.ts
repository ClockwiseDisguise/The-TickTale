import { createOfficialRegistry } from '@ticktale/characters';
import type { LiveDraft as Draft } from '@ticktale/protocol';
import { createPoolRules, type Card } from '@ticktale/protocol/preparation';

export const { inspectPool, isGood, seatPatterns, resolveCircle } = createPoolRules(createOfficialRegistry());

export type Token = { index:number; face:string; faction?:'good'|'evil' };
export function prepareBag(pool:ReturnType<typeof inspectPool>, source:Draft, randomInt:(limit:number)=>number, fabled?:string[]) {
  if(!pool.valid) throw new Error('请核对牌袋和特殊设置。');
  source={...source,reservedMinion:pool.reserve?'marionette':undefined};
  const base:Card[]=pool.resolved.map(c=>c.role==='marionette'
    ? {role:c.role,choices:{disguise:pool.spare!}} : c.role==='lordoftyphon' ? {role:c.role} : {...c});
  const {patterns,slot}=seatPatterns(base);
  const extras=pool.selectedSpares.filter(id=>id!==pool.spare);
  // 在传阅前只确定入袋的牌面。补入的善良牌和其他牌一样，可以落在任何合法的位置。
  const deck:Token[]=base.map((c,index)=>({index,face:slot(c)==='minion'
    ? extras.splice(randomInt(extras.length),1)[0]! : c.choices?.disguise ?? c.role}));
  if(pool.collective) for(const token of deck){
    const id=base[token.index]!.role;
    if(isGood(id) && id!=='bountyhunter') token.face='xizi';
  }
  const faces=base.map((_,i)=>deck[i]!.face);
  const original=base.findIndex(c=>c.role==='marionette');
  const variants=[base];
  if(original!==-1) {
    for(const [index,card] of base.entries()){
      if(index===original || (!isGood(card.role) && slot(card)!=='minion') || slot(card)==='demon' || (pool.typhon && slot(card)!=='minion') || card.choices?.disguise || card.choices?.ability) continue;
      const swap=base.slice();
      // 保留已选的认知和配方。普通善良玩家或堤丰的另一张代抽牌可作为木偶候选。
      swap[original]=slot(card)==='minion' ? card : {role:pool.spare!};
      swap[index]={role:'marionette',choices:{disguise:deck[index]!.face}};
      variants.push(swap);
    }
  }
  const orders=patterns.length ? patterns : [base.map(slot)];
  const movable=(c:Card)=>isGood(c.role) && !pool.fixedGood.has(c.role)
    && !Object.keys(c.choices??{}).length && c.outsiderAdjustment===undefined;
  let plans=variants.flatMap(cards=>{
    const kinds=cards.map(slot);
    // 先核对角色变化是否仍满足配比，座次另由合法的环形排列约束。
    if(original!==-1) {
      const remaining=cards.slice();
      const ordered=orders[0]!.map(type=>remaining.splice(remaining.findIndex(c=>slot(c)===type),1)[0]!);
      if(!resolveCircle(source,ordered,fabled)) return [];
    }
    const flexible=cards.map(movable);
    const count=flexible.filter(Boolean).length;
    return orders.map(row=>{
      // 左右各至少一人。距恶魔不超过「爪牙总数 - 1」的善良座位可能随说书人的选择变为爪牙。
      const d=row.indexOf('demon');
      const edge=pool.typhon?row.flatMap((kind,i)=>{
        const distance=Math.abs(i-d);
        return kind==='free' && Math.min(distance,row.length-distance)<pool.spareCount?[i]:[];
      }):[];
      return {row,kinds,cards,flexible,edge:count>=edge.length?edge:[]};
    });
  });
  if(!plans.length) throw new Error('没有合法的木偶邻座，请调整角色。');
  for(let i=deck.length-1;i>0;i--) {
    const j=randomInt(i+1);
    [deck[i],deck[j]]=[deck[j]!,deck[i]!];
  }
  const picked:number[]=[];
  function draw(index:number):Token {
    const fits=(candidate:Token,plan:typeof plans[number])=>{
      if(!patterns.length)return true;
      if(plan.row[picked.length]!==plan.kinds[candidate.index])return false;
      if(!plan.edge.length)return true;
      if(plan.edge.includes(picked.length))return plan.flexible[candidate.index];
      if(!plan.flexible[candidate.index])return true;
      // 不提前抽走最后几张可以补在两端的牌。
      return deck.filter(t=>plan.flexible[t.index]).length>plan.edge.filter(i=>i>picked.length).length;
    };
    const legal=deck.filter(candidate=>plans.some(plan=>fits(candidate,plan)));
    const token=legal.includes(deck[index]!) ? deck[index]! : legal[randomInt(legal.length)]!;
    plans=plans.filter(plan=>fits(token,plan));
    picked.push(token.index);
    deck.splice(deck.indexOf(token),1);
    return token;
  }
  function choices() {
    if(deck.length) throw new Error('尚未抽完。');
    // 每个合法木偶位置分别计算普通爪牙的可交换排列。只换真实角色，座号与已抽牌面不动。
    const outcomes=new Map<string,Card[]>();
    function register(row:Card[],indices:number[],pos=0) {
      if(pos<indices.length) {
        for(let j=pos;j<indices.length;j++) {
          const a=indices[pos]!, b=indices[j]!;
          const swapped=row.slice();
          swapped[a]=row[b]!;
          swapped[b]=row[a]!;
          register(swapped,indices,pos+1);
        }
        return;
      }
      const key=JSON.stringify(row);
      if(outcomes.has(key))return;
      const resolved=resolveCircle(source,row,fabled);
      if(!resolved || !pool.collective && resolved.some((c,i)=>slot(c)!=='minion' && (c.choices?.disguise??c.role)!==faces[picked[i]!]))return;
      outcomes.set(key,resolved);
    }
    for(const plan of plans){
      const row=picked.map(i=>plan.cards[i]!);
      if(!pool.typhon) { register(row,[]); continue; }
      // 传阅只确定恶魔座位和每人看过的牌。以同一名恶魔、同一木偶重新枚举左右人数。
      const demon=row.findIndex(c=>slot(c)==='demon');
      const puppet=row.findIndex(c=>slot(c)==='puppet');
      const ordinary=row.flatMap((c,i)=>slot(c)==='minion'?[i]:[]);
      for(const pattern of patterns){
        if(pattern[demon]!=='demon' || (puppet>=0 && pattern[puppet]!=='puppet'))continue;
        const seats=pattern.flatMap((kind,i)=>kind==='minion'?[i]:[]);
        const added=seats.filter(i=>!ordinary.includes(i));
        const removed=ordinary.filter(i=>!seats.includes(i));
        // 退出邪恶阵营的座位必须拿回原牌。带认知、能力或人数设置的善良牌不参与外侧换位。
        if(added.some(i=>!movable(row[i]!)))continue;
        const next=row.slice();
        for(const [j,seat] of removed.entries()){
          next[added[j]!]=row[seat]!;
          next[seat]={role:faces[picked[seat]!]!};
        }
        register(next,seats);
      }
    }
    if(!outcomes.size) throw new Error('牌面和座位不匹配。');
    return [...outcomes.values()];
  }
  return {deck,draw,choices};
}
