import {RoleChangeError, type NightContext} from '@ticktale/core';
import {defineCharacter,characterName} from '../define-character.js';
import {confirmAction,playerRef} from '../ability/ability.js';

async function care(ctx: NightContext): Promise<void> {
  if (ctx.ability.mode !== 'actual' || !ctx.ability.active || typeof ctx.gameFlags.get('lil-monsta.permanentHolder') === 'number'
    || ctx.gameFlags.get('lil-monsta.careNight') === ctx.nightNumber) return;
  const candidates = ctx.interactions.playerChoiceCandidates({candidates: ctx.players.map(playerRef), count: 1});
  const minions = ctx.players.filter(player => player.team === 'minion' && !ctx.character(player.role)?.recognition?.concealsTeam);
  const eligible = candidates.filter(candidate => minions.some(player => player.seat === candidate.seat));
  const magician = ctx.interactions.informationPrerequisite('lil-monsta.magician') === true;
  const privateChoice = !magician && ctx.interactions.informationPrerequisite('lil-monsta.poppy-grower') === true;
  if (!candidates.length || (magician && !eligible.length)) return;
  await ctx.gameFlags.set('lil-monsta.careNight', ctx.nightNumber);
  await ctx.action.run('caretaking', async () => {
    let seat: number | undefined;
    if (privateChoice) {
      for (const minion of eligible) {
        const choices = await ctx.collectChoices({seats: [minion.seat], mode: 'sequential', visibility: 'sealed',
          choiceContext: '照看小怪宝', prompt: '今晚是否愿意照看小怪宝？', questionFor: () => ({type: 'option',
            options: [{id: 'yes', label: '是'}, {id: 'no', label: '否'}]})});
        if (choices.get(minion.seat) === 'yes') {seat = minion.seat; break;}
      }
    } else if (!magician && minions.length) {
      const choices = await ctx.collectChoices({seats: minions.map(player => player.seat), mode: 'parallel', visibility: 'sealed',
        shareDrafts: true, choiceContext: '提议照看小怪宝', prompt: '请选择今晚照看小怪宝的玩家。', questionFor: () => ({type: 'player', candidates})});
      const values = [...choices.values()];
      if (typeof values[0] === 'number' && values.every(value => value === values[0])) seat = values[0];
    }
    if (seat === undefined) {
      const limited = magician || privateChoice && eligible.length > 0;
      const prompt = magician ? '请选择一名爪牙照看小怪宝。'
        : limited ? '无人接手。请指定一名爪牙照看小怪宝。' : '请指定今晚照看小怪宝的玩家。';
      const [picked] = await ctx.storyteller.decide({type: 'choosePlayer', choiceContext: '指定照看者', prompt, candidates: limited ? eligible : candidates,
        count: {min: 1, max: 1}});
      seat = picked?.seat;
    } else await confirmAction(ctx, {action: 'caretaking', targets: [seat]}, {chosenByPlayers: true});
    if (!ctx.ability.active || typeof ctx.gameFlags.get('lil-monsta.permanentHolder') === 'number' || seat === undefined) return;
    ctx.setDemonHolder(seat);
    ctx.action.resolve({ outcome: 'effective', targetSeat: seat });
    await ctx.update(draft => {draft.state.lilMonstaInitialized = true;});
    await ctx.interactions.emit({type: 'reconcile'});
  });
}
async function kill(ctx:NightContext):Promise<void> {
  if(ctx.ability.mode!=='actual'||!ctx.ability.active||ctx.gameFlags.get('lil-monsta.killNight')===ctx.nightNumber) return;
  await ctx.gameFlags.set('lil-monsta.killNight',ctx.nightNumber);
  await ctx.action.run('kill',async()=>{
    const candidates=ctx.players.filter(player=>player.alive).map(playerRef);
    if(!candidates.length)return;
    const selected=await ctx.storyteller.decide({type:'choosePlayer',choiceOperation:'kill',choiceContext:'指定死亡目标',prompt:'请选择今晚死亡的玩家，也可以放弃。',candidates,count:{min:0,max:1}});
    if(ctx.ability.active&&selected[0]) {ctx.attack.record({kind:'attack',targets:[selected[0].seat]});await ctx.kill(selected[0],{tags:['demon-ability'],sourceSeat:ctx.demonHolder()?.seat});}
  });
}
export const lilMonsta=defineCharacter('lil-monsta','小怪宝',{team:'demon',firstNightOrder:3,order:173,setup:{virtual:true,noStartingDemon:true,minionDelta:1,deferDemonNeighbor:true},recognition:{project:(_ctx,plan)=>plan.audience==='minions'?{...plan,demons:[]}:undefined},hooks:{
  planRoleMutation:async(source,mutation,before)=>{
    const chooseMinion=source.interactions.informationPrerequisite('lil-monsta.chooseMinion')===true;
    const candidates=source.scriptRoles.filter(role=>role.team==='minion').map(role=>({...role,name:characterName(role.id)??role.id}));
    if(chooseMinion&&!candidates.length)throw new RoleChangeError('没有可选的爪牙角色');
    const role=chooseMinion?await source.chooseFor(before).role({prompt:'请选择自己要变成的爪牙角色。',choiceIndex:2,choiceTotal:2,choiceContext:'小怪宝',candidates}):undefined;
    return {replacementRole:role?.id??before.role,afterCommit:async()=>{
      if(source.ability.mode!=='actual')return;
      if(!source.grantedAbilities?.some(grant=>grant.seat===0&&grant.role==='lil-monsta'&&grant.mode==='actual'))await source.grantAbility!({seat:0,role:'lil-monsta',granter:null,impairmentMode:'none',persistAfterOwnerDeath:true});
      source.setDemonHolder(mutation.seat);
      if(source.clock.phase==='night')await source.gameFlags.set('lil-monsta.careNight',source.clock.nightNumber);
      await source.interactions.emit({type:'reconcile'});
    }};
  },
  onFirstNight:care,onNight:kill,
  onNightSchedule:view=>view.nightNumber===1?[]:[{order:3,action:care},...(view.state.lilMonstaInitialized===true?[]:[{order:173,action:kill}])],
  onOtherDeath:async(ctx,event)=>ctx.interactions.emit({type:'otherDeath',event}),
  onAbilityLost:async ctx=>{
    if(ctx.ability.mode!=='actual'||ctx.grantedAbilities?.some(grant=>grant.role==='lil-monsta'&&grant.mode==='actual'))return;
    ctx.setDemonHolder(null);
    for(const key of ['lil-monsta.permanentHolder','lil-monsta.careNight','lil-monsta.killNight'])await ctx.gameFlags.set(key,null);
  },
}});
