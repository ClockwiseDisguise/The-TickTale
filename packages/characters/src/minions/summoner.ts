import type {NightContext,PluginContext,Role,IdentityRegistrationEvent,RegisteredIdentity} from '@ticktale/core';
import {defineCharacter,characterName} from '../define-character.js';
import {confirmAction,impaired,playerRef} from '../ability/ability.js';
import {chooseBluffs} from '../ability/bluffs.js';
import {comesFromGrantedRole} from '../interactions/granted-source.js';
import {booleanRuling} from '../ability/storyteller-questions.js';
import {informChangedRoles} from '../ability/role-mutation.js';
import {legionBatch} from '../interactions/legion/shared-policy.js';
import {delegatedSummoner,releaseSummoner,summonOwner,summonSpent} from '../interactions/summoner/ability-policy.js';

async function bluffs(ctx:NightContext):Promise<void> {
  if(ctx.self.seat===0||comesFromGrantedRole(ctx,'alchemist')||ctx.state.summonerBluffs===true) return;
  const picked = await chooseBluffs(ctx, '召唤师');
  if (picked.length) await ctx.inform({type:'demonBluffs',bluffs:picked});
  await ctx.update(draft=>{draft.state.summonerBluffs=true;});
}
async function summon(ctx: NightContext): Promise<void> {
  if (ctx.ability.mode !== 'actual' || !ctx.ability.active || !ctx.self.alive || ctx.clock.phase !== 'night'
    || ctx.state.summonerCreated === true || ctx.state.summonerAttempted === true || summonSpent(ctx)) return;
  if (ctx.nightNumber !== ctx.clock.nightNumber) return;
  const earlyRoles = ctx.scriptRoles.filter(role => role.team === 'demon'
    && ctx.interactions.informationPrerequisite('summoner.' + role.id) === true);
  const early = ctx.nightNumber === 2 && earlyRoles.length > 0;
  if (!early && ctx.nightNumber !== 3) return;
  const owner = summonOwner(ctx);
  if (ctx.self.seat === 0 && owner !== ctx.ability.instanceId
    && ctx.players.some(player => ctx.abilityIsEffective(player, 'summoner', owner))) return;
  if (delegatedSummoner(ctx)) {
    if (incapacitated(ctx)) return;
    await releaseSummoner(ctx);
  }
  if (early && ctx.gameFlags.get(`summoner.offered.${owner}`) === true) return;
  const choices = ctx.scriptRoles.filter(role => role.team === 'demon' && (!early || earlyRoles.includes(role)))
    .map(role => ({...role, name: characterName(role.id) ?? role.id}));
  const candidates = ctx.interactions.playerChoiceCandidates({candidates: ctx.players.map(playerRef), count: 1});
  const pairs = candidates.map(target => ({target, roles: choices.filter(role => ctx.interactions.allowsRoleChange(target, role.id))}))
    .filter(pair => pair.roles.length);
  const attempt = async () => {
    await ctx.gameFlags.set(`summoner.attempted.${owner}`, true);
    await ctx.update(draft => {draft.state.summonerAttempted = true;});
  };
  if (!pairs.length) {
    if (!early) await attempt();
    return;
  }
  await ctx.action.run('summon', async () => {
    const host = ctx.self.seat === 0;
    const storytellerTarget = host || ctx.interactions.informationPrerequisite('summoner.playerChoice') === false;
    let selected: Role | undefined;
    if (early) {
      const prompt = `今晚就召唤${choices.map(r => r.name).join('或')}吗？`;
      selected = host && choices.length === 1
        ? await ctx.storyteller.decide(booleanRuling(prompt, '提前召唤', '等到第三夜')) ? choices[0] : undefined
        : await ctx.choose.role({prompt, candidates: choices, optional: true});
      await ctx.gameFlags.set(`summoner.offered.${owner}`, true);
      if (!selected) {ctx.action.resolve({outcome: 'passed'}); return;}
    } else if (storytellerTarget && !host && choices.length > 1) {
      // A private seat choice must never narrow the player's list to that seat's legal roles.
      selected = await ctx.choose.role({prompt: '请选择要召唤的恶魔角色。', choiceIndex: 1, choiceTotal: 1, choiceContext: '仅选恶魔角色',
        candidates: choices.filter(role => pairs.some(pair => pair.roles.includes(role)))});
    }
    const seats = pairs.filter(pair => !selected || pair.roles.some(role => role.id === selected?.id)).map(pair => pair.target);
    // Seat-dependent restrictions may reveal private information. Only combine independent choices.
    const pair = !early && !storytellerTarget && pairs.every(row => row.roles.length === choices.length)
      ? await ctx.choose.playerAndRole?.({prompt: '请选择一名玩家和要召唤的恶魔角色。', candidates: seats},
        {prompt: '请选择要召唤的恶魔角色。', candidates: choices, choiceIndex: 2, choiceTotal: 2})
      : undefined;
    selected ??= pair?.role;
    const target = pair?.target ?? (storytellerTarget
      ? (await ctx.storyteller.decide({type: 'choosePlayer', choiceContext: '说书人指定的召唤对象', prompt: `请选择一名玩家成为${selected?.name ?? '恶魔'}。`,
        candidates: seats, count: {min: 1, max: 1}}))[0]!
      : await ctx.choose.player({prompt: early ? `请选择一名玩家成为${selected!.name}。` : '请选择一名玩家成为恶魔。', candidates: seats}));
    const roles = pairs.find(pair => pair.target.seat === target.seat)!.roles;
    selected ??= host
      ? await ctx.storyteller.decide({type: 'chooseRole', prompt: `请为${target.seat}号选择恶魔角色。`, candidates: roles})
      : await ctx.choose.role({prompt: '请选择要召唤的恶魔角色。', candidates: roles,
        ...(storytellerTarget ? {choiceIndex: 1, choiceTotal: 1, choiceContext: '仅选恶魔角色'} : {choiceIndex: 2, choiceTotal: 2})});
    if (!host) await confirmAction(ctx, {action: 'summon', targets: [target.seat], role: selected.id,
      ...(storytellerTarget ? {storytellerTarget: true} : {}), impaired: impaired(ctx)});
    if (!ctx.ability.active || !ctx.self.alive || summonSpent(ctx, owner)) return;
    await attempt();
    if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive || !ctx.interactions.allowsRoleChange(target, selected.id)) return;
    const existing = ctx.demons().filter(player => player.alive).length;
    const arbitrary = existing === 1 && ctx.interactions.informationPrerequisite('summoner.arbitraryDeaths') === true;
    const mutations = legionBatch(ctx, [{seat: target.seat, nextRole: selected.id, alignment: 'evil'}]);
    const known = await ctx.changeRoles(mutations);
    await ctx.gameFlags.set(`summoner.created.${owner}`, true);
    if (ctx.ability.active) await ctx.update(draft => {draft.state.summonerCreated = true;});
    await informChangedRoles(ctx, known);
    if (selected.id === 'guhuoniao' && ctx.ability.active && ctx.self.role === 'summoner'
      && ctx.players.some(p => p.seat === target.seat && p.role === selected.id)
      && ctx.interactions.informationPrerequisite('guhuoniao.summoner')) {
      const candidates = ctx.scriptRoles.filter(r => r.team === 'minion' && !ctx.players.some(p => p.role === r.id)
        && ctx.interactions.allowsRoleChange(ctx.self,r.id)).map(r => ({...r,name:characterName(r.id) ?? r.id}));
      if (candidates.length) {
        const role = await ctx.storyteller.decide({type:'chooseRole',prompt:'召唤姑获鸟成功：为召唤师选择一个不在场爪牙。',candidates});
        await informChangedRoles(ctx,await ctx.changeRoles([{seat:ctx.self.seat,nextRole:role.id}]));
      }
    }
    if (arbitrary && ctx.demons().filter(player => player.alive).length > 1) await ctx.nightDeathPolicy.activate();
    await ctx.gameFlags.set(`summoner.target.${ctx.ability.instanceId}`, target.seat);
    await ctx.interactions.emit({type: 'reconcile'});
  });
}
function incapacitated(ctx: PluginContext): boolean {
  return !!(ctx.ability.disabledBy?.some(source => source.role === 'preacher')
    || ctx.ability.impairments?.some(effect => effect.kind === 'drunk' && effect.source.role === 'courtier'));
}
function registration(ctx:PluginContext,event:IdentityRegistrationEvent):RegisteredIdentity {
  return event.query?.abilityRole==='clockmaker'&&ctx.interactions.informationPrerequisite('summoner.clockmaker')===true?{...event.truth,team:'demon'}:event.truth;
}
export const summoner=defineCharacter('summoner','召唤师',{team:'minion',firstNightOrder:8,order:15,winConditionWhileInactive:true,registrationTeams:['demon'],setup:{noStartingDemon:true,deferDemonNeighbor:true},hooks:{
  onFirstNight:async ctx=>{await bluffs(ctx);if(ctx.nightNumber>=2)await summon(ctx);},onNight:summon,
  passive: { abilitySpent: ctx => summonSpent(ctx) || ctx.state.summonerAttempted === true },
  onIdentityRegistration:registration,onIdentityRegistrationOptions:(ctx,event)=>[registration(ctx,event)],
  winCondition:async(ctx,event)=>{
    if(ctx.ability.mode!=='actual'||ctx.self.seat===0&&!ctx.ability.active)return null;
    const owner=summonOwner(ctx);
    const spent=summonSpent(ctx,owner);
    if(delegatedSummoner(ctx)&&(spent||!ctx.self.alive||!incapacitated(ctx)))await releaseSummoner(ctx);
    if(ctx.state.summonerCreated===true||ctx.gameFlags.get(`summoner.created.${owner}`)===true)return null;
    const jinx=await ctx.interactions.winCondition(event);if(jinx)return jinx;
    if(ctx.demons().some(player=>player.alive)||delegatedSummoner(ctx))return null;
    if(!ctx.self.alive||spent||ctx.state.summonerAttempted===true||(ctx.clock.nightNumber>=3&&(impaired(ctx)||!ctx.ability.active)))
      return {winner:comesFromGrantedRole(ctx,'alchemist')?'evil':'good',reason:'summoner-failed'};
    return null;
  },
  onAbilityLost:async(ctx,event)=>{
    await releaseSummoner(ctx);
    if(event.reason==='roleChange') await ctx.interactions.emit({type:'abilityLost',event});
  },
}});
