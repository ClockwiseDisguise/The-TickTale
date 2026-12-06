import { expect, it } from 'vitest';
import { journalCategory, type JournalEntry, type JournalEvent, type GameId, type RoomId } from '@ticktale/core';
import { knownDayAbilities } from '../src/day-abilities.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom,createTestRegistry } from './test-kit.js';
import { klutz } from '../../characters/src/outsiders/klutz.js';
import { baron } from '../../characters/src/minions/baron.js';
const registry = createTestRegistry();
function entry(seq: number, event: JournalEvent, day = 1, phase: 'day'|'night' = 'day'): JournalEntry {
  return { id: `event-${seq}`, seq, day, phase, category: journalCategory(event), audience: event.type === 'public.claim' || event.type === 'life.announced' ? {kind:'public'} : {kind:'seat',seat:event.type==='information.received'?event.recipientSeat:1}, event };
}
it('渔夫次数仅依赖本人已知建议，其他座位回执不泄漏', () => {
  const entries=[entry(1,{type:'information.received',recipientSeat:2,channel:'ability',actualMessage:{type:'fishermanAdvice',advice:'等待'}})];
  expect(knownDayAbilities({registry,seat:1,role:'fisherman',day:1,entries})).toMatchObject([{role:'fisherman',remaining:1}]);
  entries.push(entry(2,{type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'fishermanAdvice',advice:'先交流再提名'}}));
  expect(knownDayAbilities({registry,seat:1,role:'fisherman',day:1,entries})).toMatchObject([{role:'fisherman',remaining:0}]);
});
it('仅从本席认知与送达回执导出艺术家次数，重新获得角色时恢复', () => {
  const entries = [entry(1,{type:'information.received',recipientSeat:1,channel:'setup',actualMessage:{type:'identity',role:'artist',alignment:'good'}}),entry(2,{type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'artistAnswer',question:'2号善良吗',answer:'yes'}})];
  expect(knownDayAbilities({registry,seat:1,role:'artist',day:1,entries})).toMatchObject([{role:'artist',remaining:0,epoch:'event-1'}]);
  entries.push(entry(3,{type:'information.received',recipientSeat:1,channel:'setup',actualMessage:{type:'identity',role:'artist',alignment:'good'}}));
  expect(knownDayAbilities({registry,seat:1,role:'artist',day:1,entries})).toMatchObject([{role:'artist',remaining:1,epoch:'event-3'}]);
});
it('哲学家的本人角色选择提供获取能力元数据，不读取能力生效或醉毒', () => {
  const entries=[entry(1,{type:'choice.made',chooserSeat:1,displayRole:'philosopher',choiceKind:'role',selection:{role:'juggler'}},2,'night')];
  expect(knownDayAbilities({registry,seat:1,role:'philosopher',day:3,entries})).toMatchObject([{role:'juggler',epoch:'event-1',firstDay:3,remaining:5}]);
  entries.push(entry(2,{type:'public.claim',seat:1,claim:{type:'roleGuess',guesses:[{target:{seat:2},role:'imp'},{target:{seat:3},role:'sage'}]}},3));
  expect(knownDayAbilities({registry,seat:1,role:'philosopher',day:3,entries})).toMatchObject([{remaining:3}]);
});
it('呆瓜只根据公开死亡开放选择，其他玩家的私密回执不影响本席次数', () => {
  const entries=[entry(1,{type:'information.received',recipientSeat:2,channel:'ability',actualMessage:{type:'artistAnswer',question:'?',answer:'no'}})];
  expect(knownDayAbilities({registry,seat:1,role:'artist',day:1,entries})).toMatchObject([{remaining:1}]);
  expect(knownDayAbilities({registry,seat:1,role:'klutz',day:1,entries})).toMatchObject([{remaining:0,publiclyDead:false}]);
  entries.push(entry(2,{type:'life.announced',seat:1,alive:false}));
  expect(knownDayAbilities({registry,seat:1,role:'klutz',day:1,entries})).toMatchObject([{remaining:1,publiclyDead:true}]);
});

it('哲学家复活后不复用旧获取，但保留当夜在公开复活公告前的新获取',()=>{
  const old=entry(1,{type:'choice.made',chooserSeat:1,displayRole:'philosopher',choiceKind:'role',selection:{role:'artist'}},0,'night');
  const death=entry(2,{type:'life.announced',seat:1,alive:false});
  const revival=entry(4,{type:'life.announced',seat:1,alive:true},2);
  expect(knownDayAbilities({registry,seat:1,role:'philosopher',day:2,entries:[old,death,revival]})).toEqual([]);
  const gained=entry(3,{type:'choice.made',chooserSeat:1,displayRole:'philosopher',choiceKind:'role',selection:{role:'artist'}},1,'night');
  expect(knownDayAbilities({registry,seat:1,role:'philosopher',day:2,entries:[old,death,gained,revival]})).toMatchObject([{role:'artist',epoch:'event-3',remaining:1}]);
});

it('真实房间中呆瓜完成首死选择、公开复活并再次死亡后获得新的能力周期',async()=>{
  const registry=createTestRegistry();registry.register(klutz);registry.register(baron);
  registry.register({id:'investigator',team:'townsfolk',order:20,hooks:{onNight:async ctx=>{await ctx.revive(ctx.players.find(player=>player.seat===1)!);}}});
  const game=createGameSession({roomId:'revive-room' as RoomId,gameId:'revive-game' as GameId,registry,random:createTestRandom(),manualProgression:true});
  const host={kind:'storyteller'} as const,actor={kind:'player',seat:1} as const;
  const roles=['klutz','butler','investigator','baron','imp'];
  try{
    await game.start({gameId:'revive-game' as GameId,script:{roles,minPlayers:5,maxPlayers:5},seats:roles.map((role,index)=>({seat:index+1,role})),options:{spectatorVisibility:'public'}});
    await game.dispatch({type:'enterNight'},host);await game.dispatch({type:'enterDay'},host);
    await game.dispatch({type:'storytellerKill',target:1},host);
    const originalEpoch=game.snapshot(actor).dayAbilities!.find(ability=>ability.role==='klutz')!.epoch;
    const choice=game.dispatch({type:'publicClaim',intentId:'first-life',claim:{type:'custom',tag:'klutz',text:'2'}},actor);
    await expect.poll(()=>game.snapshot(host).pendingDeclarationReview).toBeDefined();
    const review=game.snapshot(host).pendingDeclarationReview!;
    await game.dispatch({type:'reviewDeclaration',id:review.id,actor:review.actor,day:review.day,allow:true},host);await choice;
    expect(game.snapshot(actor).dayAbilities).toMatchObject([{role:'klutz',remaining:0}]);
    await game.dispatch({type:'enterNight'},host);await game.dispatch({type:'enterDay'},host);
    expect(game.state.players[0]!.alive).toBe(true);
    expect(game.snapshot(actor).dayAbilities).toMatchObject([{role:'klutz',publiclyDead:false}]);
    await game.dispatch({type:'storytellerKill',target:1},host);
    const ability=game.snapshot(actor).dayAbilities!.find(value=>value.role==='klutz')!;
    expect(ability).toMatchObject({remaining:1,publiclyDead:true});expect(ability.epoch).not.toBe(originalEpoch);
  }finally{game.close();}
});
