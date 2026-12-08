import { expect, it } from 'vitest';
import type { AccountId, GameId, RoomId, CharacterPlugin } from '@ticktale/core';
import { createGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager } from '../src/index.js';
import { createHumanRoom, createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, setTestPreset, startTestGame } from './test-kit.js';

const host={accountId:'phrase-host' as AccountId,displayName:'说书人'};
const command={type:'recordPhraseTrigger',seat:1,phraseKey:'confirmed-secret-key',channel:'public',count:2,intentId:'phrase-once'} as const;
it('authenticates the room phrase entry, delivers only once on replay, and keeps evidence private',async()=>{
  const seen:number[]=[];
  const registry=createTestRegistry();registry.register({id:'washerwoman',team:'townsfolk',hooks:{onPhraseTriggered:async(_ctx,event)=>{seen.push(event.count);}}});
  const manager=createRoomManager({repository:createInMemoryRoomRepository(),keys:createTestRoomKeyHasher(),joinThrottle:createInMemoryJoinThrottle(),registry,random:createTestRandom(),gameId:createTestGameIds('phrase'),roomId:()=> '123456' as RoomId,now:()=>1000,manualProgression:true});
  const room=await createHumanRoom(manager,host,{title:'短语权限',roomKey:'phrase-key',seatCount:5});
  const players=Array.from({length:5},(_,i)=>({accountId:`phrase-p${i+1}` as AccountId,displayName:`玩家${i+1}`}));
  const roles=['washerwoman','librarian','investigator','poisoner','imp'];
  try{
    for(const [i,player] of players.entries()){await manager.join(room.id,player,'phrase-key');await manager.sit(room.id,player.accountId,i+1);}
    const observer={accountId:'phrase-spectator' as AccountId,displayName:'旁观者'};await manager.join(room.id,observer,'phrase-key');
    await manager.setScript(room.id,host.accountId,{id:'phrase-script',name:'短语脚本',roles,minPlayers:5,maxPlayers:5});
    for(const [i,role] of roles.entries())setTestPreset(manager,room.id,i+1,role);
    await startTestGame(manager,room.id,host.accountId).completed;
    await manager.dispatch(room.id,host.accountId,{type:'enterNight'}).completed;
    await expect(manager.dispatch(room.id,players[0]!.accountId,command).completed).rejects.toThrow();
    await expect(manager.dispatch(room.id,observer.accountId,command).completed).rejects.toThrow();
    await manager.dispatch(room.id,host.accountId,command).completed;
    await manager.dispatch(room.id,host.accountId,command).completed;
    expect(seen).toEqual([2]);
    for(const accountId of [players[0]!.accountId,observer.accountId]){
      const snap=await manager.getGameSnapshot(room.id,accountId);
      const page=await manager.getGameJournal(room.id,accountId,0,snap.journalEpoch,100);
      expect(page.entries.some(e=>e.event.type==='phrase.triggered')).toBe(false);
    }
    const snap=await manager.getGameSnapshot(room.id,host.accountId);
    const page=await manager.getGameJournal(room.id,host.accountId,0,snap.journalEpoch,100);
    expect(page.entries.filter(e=>e.event.type==='phrase.triggered')).toHaveLength(1);
  }finally{await manager.dispatch(room.id,host.accountId,{type:'forceEnd',winner:'good',reason:'测试清理'}).completed;await manager.close(room.id,host.accountId);}
});

it('alignment-only receipts preserve the concealed role and identity epoch',async()=>{
  const registry=createTestRegistry();
  const sender:CharacterPlugin={id:'drunk',team:'outsider',hooks:{onPhraseTriggered:async ctx=>{await ctx.inform({type:'alignment',alignment:'evil'});}}};registry.register(sender);
  const game=createGameSession({roomId:'concealed-alignment-room' as RoomId,gameId:'concealed-alignment-game' as GameId,registry,random:createTestRandom(),manualProgression:true,deliveryDelay:{minSeconds:0,maxSeconds:0}});
  const roles=['drunk','washerwoman','librarian','investigator','poisoner','imp'];
  const owner={kind:'player',seat:1} as const,storyteller={kind:'storyteller'} as const;
  try{
    await game.start({gameId:game.gameId,script:{roles,minPlayers:6,maxPlayers:6},seats:roles.map((role,i)=>({seat:i+1,role})),options:{spectatorVisibility:'public'}});
    await game.dispatch({type:'enterNight'},storyteller);
    game.rememberIdentity(1,{role:'monk',alignment:'good'});
    const before=game.snapshot(owner);
    await game.dispatch(command,storyteller);
    expect(game.snapshot(owner).view).toMatchObject({self:{identity:{role:'monk',alignment:'evil'}}});
    expect(game.snapshot(owner).dayAbilities).toEqual(before.dayAbilities);
    expect(game.state.players[0]!.role).toBe('drunk');
    const after=game.snapshot(owner);const page=game.journalPage(owner,{afterOffset:0,epoch:after.journalEpoch,limit:100});
    expect(page.entries.filter(e=>e.event.type==='information.received'&&e.event.actualMessage.type==='alignment')).toHaveLength(1);
  }finally{game.close();}
});
