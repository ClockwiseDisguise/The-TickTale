import type { PluginContext, SetupCandidateView } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { perceivedRole, type PerceivedRole } from '../ability/perceived-role.js';
import { impaired } from '../ability/ability.js';
import { comesFromGrantedRole } from '../interactions/granted-source.js';

function available(id:string, seats:readonly {role:string}[]) {
  return !['drunk','lunatic'].includes(id) && !seats.some(p => p.role === id);
}
function disguises(view:SetupCandidateView) {
  return view.scriptRoles.filter(id => {
    const role = view.registry.get(id);
    return role?.team === 'outsider' && !role.setup?.virtual && available(id,view.seats);
  });
}
async function prepare(ctx:PluginContext) {
  if (comesFromGrantedRole(ctx,'boffin')) throw new Error('科学怪人不能授予悟道者能力');
  const existing = ctx.state.wudaozhe as PerceivedRole | undefined;
  if (existing) return {role:existing.disguise,alignment:ctx.self.alignment};
  const candidates = ctx.scriptRoles.filter(r => r.team === 'outsider' && !ctx.character(r.id)?.setup?.virtual
    && available(r.id,ctx.players)).map(r => ({...r,name:characterName(r.id) ?? r.id}));
  if (!candidates.length) throw new Error('悟道者需要一个不在场的可发牌外来者');
  const disguise = ctx.setup.choices.disguise ?? (await ctx.storyteller.decide({type:'chooseRole',prompt:'悟道者：选择他以为自己是的外来者。',candidates})).id;
  const plugin = ctx.character(disguise);
  if (!plugin || !candidates.some(r => r.id === disguise)) throw new Error('悟道者的认知角色不合法');
  await ctx.update(d => { d.state.wudaozhe = {disguise,firstNightOrder:plugin.firstNightOrder,order:plugin.order,actsWhileDead:plugin.actsWhileDead} satisfies PerceivedRole; });
  return {role:disguise,alignment:ctx.self.alignment};
}

const perceived = perceivedRole('wudaozhe');
export const wudaozhe = defineCharacter('wudaozhe','悟道者',{
  team:'townsfolk', concealedInformationSource:true, actsWhileDead:true,
  grimoire:{perception:disguises},
  setup:{requirements:[{id:'disguise',kind:'role',prompt:'悟道者的外来者身份',candidates:disguises}]},
  dayAbilities:perceived.dayAbilities,
  hooks:{
    ...perceived.hooks, onSetup:prepare, onDealIdentity:prepare,
    onEvilInfluence:async ctx => {
      if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
      await ctx.action.run('enlighten',async () => {
        const base = ctx.scriptRoles.filter(r => r.team === 'townsfolk' && !ctx.character(r.id)?.setup?.virtual
          && r.id !== 'wudaozhe' && !ctx.players.some(p => p.role === r.id));
        const pool = ctx.interactions.characterCandidates({purpose:'enlighten',candidates:base.map(r => r.id)});
        const candidates = pool.filter(id => ctx.interactions.allowsRoleChange(ctx.self,id))
          .map(id => ({id,team:'townsfolk' as const,name:characterName(id) ?? id}));
        if (!candidates.length) { ctx.action.resolve({outcome:'noChange'}); return; }
        const chosen = await ctx.storyteller.decide({type:'chooseRole',prompt:'悟道者：原效果生效前，先令他变为一个不在场的镇民。',candidates});
        await ctx.changeRoles([{seat:ctx.self.seat,nextRole:chosen.id}],{enforceRoleLimits:true,deferIdentity:true});
        ctx.action.resolve({outcome:'effective',targetSeat:ctx.self.seat});
      });
    },
  },
});
