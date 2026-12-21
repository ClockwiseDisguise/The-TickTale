import type { NightContext, PluginContext } from '@ticktale/core';
import type { CharacterDefinition } from '../define-character.js';

export const requestDemons = ['riot','legion','leviathan','pukka','zombuul','yaggababble'];
const key = (ctx:PluginContext,seat:number) => 'xizi.request.'+ctx.abilityInstanceIdFor({seat,alive:true});
function eligible(ctx:PluginContext) {
  return ctx.ability.mode === 'actual' && ctx.self.role === ctx.ability.role && ctx.self.alive
    && ctx.scriptRoles.some(r => r.id === 'xizi') && ctx.interactions.informationPrerequisite('xizi.request.'+ctx.self.role);
}

async function resolve(ctx:NightContext) {
  if (!eligible(ctx)) return;
  const members = ctx.players.filter(p => p.role === ctx.self.role && (p.actualAlive ?? p.alive));
  const group = members.map(p => p.seat);
  const completed = 'xizi.resolved.'+ctx.self.role;
  if (!group.length || ctx.gameFlags.get(completed) === ctx.nightNumber) return;
  await ctx.gameFlags.set(completed,ctx.nightNumber);
  await ctx.action.run('privateRequest',async () => {
    let requested = group.some(seat => ctx.gameFlags.get(key(ctx,seat)) === ctx.nightNumber);
    if (!requested) {
      const answers = await ctx.collectChoices({mode:'parallel',visibility:'sealed',seats:group,choiceContext:'戏子相克',
        prompt:'剧本包含戏子。是否私下请求说书人令自己今晚死亡？仅凭这个问题无法判断戏子是否在场。',
        questionFor:() => ({type:'option',options:[{id:'stay',label:'不请求'},{id:'die',label:'请求死亡'}]})});
      requested = [...answers.values()].includes('die');
    }
    if (requested && (group.length > 1 || ctx.self.role === 'legion')) {
      const answers = await ctx.collectChoices({mode:'parallel',visibility:'sealed',seats:group,choiceContext:'共同确认',
        prompt:'有同伴提出死亡请求。是否同意所有同角色玩家一起死亡？需要全员同意。',
        questionFor:() => ({type:'option',options:[{id:'stay',label:'不同意'},{id:'agree',label:'同意共同死亡'}]})});
      requested = group.every(seat => answers.get(seat) === 'agree');
    }
    if (!requested) {ctx.action.resolve({outcome:'passed'});return;}
    for (const member of members) {
      await ctx.gameFlags.set('xizi.trueDeath',member.seat);
      try { await ctx.kill(member,{tags:['pierce'],delegatedAttack:true}); }
      finally { await ctx.gameFlags.set('xizi.trueDeath',null); }
    }
    ctx.action.resolve({outcome:'effective'});
  });
}

export function withDeathRequest(definition:CharacterDefinition):CharacterDefinition {
  const {hooks,dayAbilities} = definition;
  return {...definition,dayAbilities:{...dayAbilities,project:view => {
    const current = dayAbilities?.project?.(view) ?? {abilities:[]};
    if (!view.scriptRoles?.some(r => r.id === 'xizi')) return current;
    const sent = view.entries.some(({day,phase,event}) => day === view.day && phase === 'day'
      && event.type === 'choice.made' && event.chooserSeat === view.seat && event.grantedByOther
      && event.displayRole === view.role && 'role' in event.selection && event.selection.role === 'xizi');
    return {...current,abilities:[...current.abilities,{role:'xiziDeath',remaining:sent?0:1,epoch:'xizi-'+view.day}]};
  }},hooks:{...hooks,
    onPrivateVisit:async (ctx,event) => {
      if (event.request.type !== 'xiziDeath') return hooks.onPrivateVisit?.(ctx,event);
      if (eligible(ctx)) await ctx.gameFlags.set(key(ctx,ctx.self.seat),ctx.clock.nightNumber);
    },
    onNightSchedule:view => {
      const scheduled = hooks.onNightSchedule?.(view) ?? [];
      return view.scriptRoles?.some(r => r.id === 'xizi') ? [...scheduled,{order:396,action:resolve}] : scheduled;
    },
  }};
}
