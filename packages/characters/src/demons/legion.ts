import type {IdentityRegistrationEvent,NightContext,PluginContext,RegisteredIdentity} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {impaired,playerRef} from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { concealedMagicians } from '../interactions/magician/legion.js';
import { hasGoodVoter } from '../ability/good-voter.js';

function options(ctx:PluginContext,event:IdentityRegistrationEvent): readonly RegisteredIdentity[] {
  if (event.reading==='alignment' || event.query?.comparedRole || impaired(ctx)) return [event.truth];
  if (event.query?.abilityRole==='preacher' && ctx.interactions.informationPrerequisite('legion.preacher')===true) return [event.truth];
  return [event.truth,{...event.truth,team:'minion'}];
}
async function act(ctx:NightContext):Promise<void> {
  if (!ctx.ability.active || impaired(ctx) || ctx.gameFlags.get('legion.killNight')===ctx.nightNumber) return;
  await ctx.gameFlags.set('legion.killNight',ctx.nightNumber);
  await ctx.action.run('kill',async()=>{
    const selected=await ctx.storyteller.decide({type:'choosePlayer',prompt:'军团：说书人可选择一名玩家死亡，或不杀人',candidates:ctx.players.filter(player=>player.alive).map(playerRef),count:{min:0,max:1}});
    if(selected[0]) {ctx.attack.record({kind:'attack',targets:[selected[0].seat]});await ctx.kill(selected[0],{tags:['demon-ability']});}
    else ctx.attack.record({kind:'pass',targets:[]});
  });
}
async function recognize(ctx:NightContext):Promise<void> {
  if(ctx.ability.mode!=='actual'||ctx.gameFlags.get('legion.recognized')===true||ctx.interactions.informationPrerequisite('legion.magician')!==true)return;
  if(ctx.abilityProviders('poppygrower').some(player=>player.alive&&ctx.abilityIsEffective(player,'poppygrower')))return;
  await ctx.gameFlags.set('legion.recognized',true);
  await ctx.action.run('recognition',async()=>{
    let remaining=ctx.players.filter(player=>player.role==='legion').map(playerRef);
    const hidden = concealedMagicians(ctx);
    const good = ctx.players.filter(player => player.alignment === 'good' && !hidden.has(player.seat)).map(player => ({ seat: player.seat }));
    let first=true;
    while(remaining.length){
      const group=remaining.length===1?remaining:await ctx.storyteller.decide({type:'choosePlayer',prompt:'请选择这一组共同醒来的军团玩家。',candidates:remaining,count:{min:1,max:first?Math.max(1,remaining.length-1):remaining.length}});
      const demons = group.map(player => ({ seat: player.seat }));
      for (const player of group) {
        // Each recipient already knows their own Legion role. No other group is included.
        await ctx.informAbilityPlayer(player, { type: 'teamRecognition', audience: 'demon', demons, minions: [] }, { revealSource: true });
        await ctx.informPlayer(player, { type: 'alignmentPlayers', alignment: 'good', players: good });
      }
      remaining=remaining.filter(player=>!group.some(chosen=>chosen.seat===player.seat));first=false;
    }
  });
}
export const legion=defineCharacter('legion','军团',{team:'demon',firstNightOrder:4,order:171,registrationTeams:['minion'],setup:{rules:['majority-self']},recognition:{bluffs:false,project:(ctx,plan)=>ctx.interactions.informationPrerequisite('legion.magician')===true?undefined:plan},hooks:{
  onSetup:async ctx=>{
    if(ctx.clock.nightNumber!==1 || ctx.players.filter(player=>player.role==='legion').length<=ctx.players.length/2) return;
    for(const player of ctx.players.filter(player=>['engineer','hatter'].includes(player.role))) {
      if(ctx.interactions.informationPrerequisite(`legion.disable.${player.role}`)!==true) continue;
      await ctx.silenceAbility(player);
      if(player.role==='engineer' && ctx.gameFlags.get('legion.engineerInformed')!==true) {
        await ctx.informAbilityPlayer(player,{type:'roleInPlay',role:'legion'});await ctx.gameFlags.set('legion.engineerInformed',true);
      }
    }
  },
  onFirstNight:recognize,onNight:act,
  onNightSchedule:view=>view.nightNumber===1?[]:[{order:4,action:recognize}],
  onDeath:async(ctx,event)=>{
    if(!event.tags.includes('execution')||ctx.interactions.informationPrerequisite('legion.minstrel')!==true)return;
    await ctx.gameFlags.set('legion.minstrelUntil',ctx.clock.dayNumber+1);
    for(const minstrel of ctx.abilityProviders('minstrel').filter(player=>player.alive)) {
      const reveal=await ctx.storyteller.decide(booleanRuling(
        `要告诉${minstrel.seat}号吟游诗人，被处决的${ctx.self.seat}号是军团吗？`, '告知', '不告知'));
      if(reveal)await ctx.informAbilityPlayer(minstrel,{type:'roleInPlay',role:'legion'});
    }
  },
  onIdentityRegistrationOptions:options,
  onIdentityRegistration:async(ctx,event)=>{
    const allowed=options(ctx,event); if(allowed.length===1) return allowed[0]!;
    const answer=await ctx.storyteller.decide({type:'registerPlayer',...(event.query ? {registrationQuery:event.query} : {}),prompt:'军团：本次登记为恶魔或爪牙',player:ctx.self,allowed:allowed.map(identity=>({team:identity.team}))});
    return {...event.truth,team:answer.team??event.truth.team};
  },
  onChosen:async(ctx,event)=>{
    if(event.role!=='preacher'||event.mode!=='actual'||!event.targets.some(target=>target.seat===ctx.self.seat)||ctx.interactions.informationPrerequisite('legion.preacher')!==true) return;
    const reveal=await ctx.storyteller.decide(booleanRuling(
      `要告诉${event.chooser.seat}号传教士，所选的${ctx.self.seat}号是军团吗？`, '告知', '不告知'));
    if(reveal) await ctx.informAbilityPlayer(event.chooser,{type:'roleInPlay',role:'legion'});
  },
  passive:{
    effectImmunity:(ctx,intent)=>intent.target.seat===ctx.self.seat&&intent.source.role==='minstrel'&&ctx.interactions.informationPrerequisite('legion.minstrel')===true&&Number(ctx.gameFlags.get('legion.minstrelUntil')??-1)>=ctx.clock.dayNumber,
    voteInvalidation:async(ctx,ballots)=>{
      if(impaired(ctx)||!ctx.ability.active) return false;
      // 一轮提名只判定一次，不能因军团人数重复询问同一张票。
      const first = ctx.abilityProviders('legion').find(player => player.alive && ctx.abilityIsEffective(player, 'legion'));
      if (first && first.seat !== ctx.self.seat) return false;
      return !await hasGoodVoter(ctx, ballots);
    },
  },
}});
