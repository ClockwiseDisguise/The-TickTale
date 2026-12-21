import type { NightContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { brewKey, chooseTownsfolk, mark } from '../ability/role-information.js';

const labels:Record<string,string> = {
  yes:'是', no:'否', unknown:'无法判断', good:'善良', evil:'邪恶', neither:'均势',
  clockwise:'顺时针', counterclockwise:'逆时针', equal:'相等',
};
const limits:Record<string,number> = { empath:2,chambermaid:2,juggler:5 };
const numeric = new Set(['empath','chambermaid','juggler','oracle','chef','clockmaker','mathematician']);
function format(ctx:NightContext, role:string) {
  const size = ctx.players.length;
  if (numeric.has(role)) {
    const max = limits[role] ?? (role === 'clockmaker' ? Math.floor(size/2) : size-1);
    return [Array.from({length:max+1},(_,i) => String(i)).filter(n => role !== 'clockmaker' || n !== '0')];
  }
  if (['fortuneteller','flowergirl','towncrier','seamstress','yinluren','zhifu','yishi'].includes(role)) return [['yes','no']];
  if (role === 'artist') return [['yes','no','unknown']];
  if (role === 'general') return [['good','evil','neither']];
  if (role === 'villageidiot') return [['good','evil']];
  if (role === 'shugenja') return [['clockwise','counterclockwise']];
  if (role === 'qintianjian') return [['clockwise','counterclockwise','equal']];
  const seats = ctx.players.map(p => String(p.seat));
  if (['balloonist','steward','highpriestess','bountyhunter','choirboy','bingbi','nightwatchman'].includes(role)) return [seats];
  if (['knight','sage','dianxiaoer'].includes(role)) return [seats,seats];
  if (role === 'noble') return [seats,seats,seats];
  const ids = (teams:string[]) => ctx.scriptRoles.filter(r => teams.includes(r.team)).map(r => r.id);
  if (role === 'dreamer') return [ids(['townsfolk','outsider']),ids(['minion','demon'])];
  if (['washerwoman','investigator','librarian'].includes(role)) {
    const list = ids([role === 'washerwoman' ? 'townsfolk' : role === 'investigator' ? 'minion':'outsider']);
    return [seats,seats,list];
  }
  if (['king','ravenkeeper','undertaker','tixingguan','pixie'].includes(role))
    return [ids(role === 'pixie' ? ['townsfolk']:['townsfolk','outsider','minion','demon'])];
  return [];
}

async function brew(ctx:NightContext) {
  await ctx.action.run('brew',async () => {
    const role = await chooseTownsfolk(ctx,'酿酒师：指定一个镇民角色，替换他下次从自身能力获得的信息。');
    const parts = role ? format(ctx,role) : [];
    const values:string[] = [];
    for (const part of parts) {
      const options = part.filter(id => !values.includes(id)).map(id => ({
        id,label:labels[id] ?? characterName(id) ?? (numeric.has(role!) ? id : id+' 号'),
      }));
      if (!options.length) break;
      const prompt = '指定'+characterName(role!)+'下次得到的信息'+(parts.length > 1 ? '（第 '+(values.length+1)+' 项，共 '+parts.length+' 项）':'');
      const answers = await ctx.collectChoices({ seats:[ctx.self.seat],mode:'sequential',visibility:'sealed',choiceContext:'酿酒师',
        prompt:'酿酒师：'+prompt, concealedPrompt:prompt,
        questionFor:() => ({type:'option',options}) });
      const answer = answers.get(ctx.self.seat);
      if (typeof answer !== 'string') break;
      values.push(answer);
    }
    const valid = role && parts.length && parts.length === values.length && ctx.ability.mode === 'actual' && ctx.ability.active;
    if (valid) {
      const seats = values.filter(id => /^\d+$/.test(id));
      if (seats.length > 1) values.splice(0,seats.length,...seats.sort((a,b) => Number(a)-Number(b)));
      await ctx.gameFlags.set(brewKey(role),mark(ctx,values.join(',')));
    }
    ctx.action.resolve({outcome:valid?'scheduled':'noChange'});
  });
}

export const niangjiushi = defineCharacter('niangjiushi','酿酒师',{
  team:'minion', firstNightOrder:118, order:90,
  hooks:{onFirstNight:brew,onNight:brew,onAbilityLost:async ctx => {
    const owner = mark(ctx,'');
    for (const {id} of ctx.scriptRoles) {
      const current = ctx.gameFlags.get(brewKey(id)) as ReturnType<typeof mark> | undefined;
      if (current?.instance === owner.instance) await ctx.gameFlags.set(brewKey(id),null);
    }
  }},
});
