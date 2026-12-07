import { expect, it } from 'vitest';
import type { AccountId, GameId, RoomId, GameInformation } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { createGameSession, type GameSession } from '../src/game-session.js';
import { createTestRandom } from './test-kit.js';

const host = {kind:'storyteller'} as const;
async function setup(options:{widow?:boolean;lateDeath?:boolean;noPoppy?:boolean;earlyDeath?:boolean}={}) {
  const registry=createOfficialRegistry();
  const roles=[options.noPoppy?'mayor':'poppygrower','magician',options.widow?'widow':'poisoner','imp','monk','chef','soldier'];
  for(const role of ['mayor','poisoner','imp','monk','chef','soldier']) registry.register({...registry.get(role)!,hooks:{}});
  if(options.lateDeath) registry.register({id:'chef',team:'townsfolk',order:200,hooks:{onNight:async ctx=>{await ctx.kill({seat:1,alive:true});}}});
  if(options.earlyDeath) registry.register({id:'chef',team:'townsfolk',firstNightOrder:8,hooks:{onFirstNight:async ctx=>{await ctx.kill({seat:1,alive:true});}}});
  const game=createGameSession({roomId:'123456' as RoomId,gameId:'wpm-test' as GameId,registry,random:createTestRandom(),
    members:roles.map((_,index)=>({accountId:`p${index+1}` as AccountId,seat:index+1})),
    decideStoryteller:async decision=>{
      const q=decision.question as {type:string;form?:{type:string;editable?:boolean;players?:unknown}};
      if(q.form?.type==='bluffs') return ['savant','artist','juggler'];
      if(q.form?.type==='confirmation') return {confirmed:true};
      if(q.form?.type==='grimoire') return {confirmed:true,...(q.form.editable?{players:q.form.players}:{})};
      if(q.type==='choosePlayer') return [{seat:5}];
      return true;
    },
  });
  await game.start({gameId:game.gameId,script:{roles:[...roles,'savant','artist','juggler'],minPlayers:7,maxPlayers:7},
    seats:roles.map((role,index)=>({role,seat:index+1})),options:{spectatorVisibility:'public'}});
  game.setStorytellerMode('automated');
  return game;
}
async function run(game:GameSession, command:Parameters<GameSession['dispatch']>[0]) {
  let done=false;
  const work=game.dispatch(command,host).finally(()=>{done=true;});void work.catch(()=>{});
  for(let i=0;i<100&&!done;i++) {
    for(const decision of game.pending) if(decision.kind==='choose') game.answer(decision.id,[5]);
    const grant=game.snapshot({kind:'player',seat:3},'p3' as AccountId).grimoire;
    if(grant?.id){
      game.grimoireOperation('open',grant.id,{kind:'player',seat:3},'p3' as AccountId);
      game.grimoireOperation('finish',grant.id,{kind:'player',seat:3},'p3' as AccountId);
    }
    game.tick();await new Promise(resolve=>setTimeout(resolve,0));
  }
  expect(done).toBe(true);await work;
}
function recognition(game:GameSession) {
  return game.state.journal.entries.filter(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='teamRecognition');
}

it('blocks first-night recognition but preserves bluffs and Widow poison/call when her Grimoire is denied',async()=>{
  const game=await setup({widow:true});
  try{
    await run(game,{type:'enterNight'});
    expect(recognition(game)).toEqual([]);
    expect(game.state.journal.entries.some(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='demonBluffs')).toBe(true);
    expect(game.state.journal.entries.some(entry=>entry.event.type==='grimoire.display'&&entry.event.state==='opened')).toBe(false);
    expect(game.getStorytellerContext().players.find(player=>player.seat===5)?.poisoned).toBe(true);
    expect(game.state.journal.entries.some(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='roleInPlay')).toBe(true);
  }finally{game.close();}
});

it.each([false,true])('sends Magician candidate lists to real recipients after a valid Poppy death (late=%s)',async lateDeath=>{
  const game=await setup({lateDeath});
  try{
    await run(game,{type:'enterNight'});await run(game,{type:'enterDay'});
    if(!lateDeath) await run(game,{type:'storytellerKill',target:1});
    await run(game,{type:'endDay'});await run(game,{type:'enterNight'});
    const entries=recognition(game);
    expect(entries.map(entry=>entry.event.type==='information.received'&&entry.event.recipientSeat)).toEqual([3,4]);
    for(const entry of entries){
      const message=(entry.event as {actualMessage:GameInformation}).actualMessage;
      if(message.type!=='teamRecognition') throw new Error('missing candidate receipt');
      expect(message.demons.map(player=>player.seat).sort()).toEqual(message.audience==='minions'?[2,4]:[4]);
      expect(message.minions.map(player=>player.seat).sort()).toEqual(message.audience==='demon'?[2,3]:[3]);
    }
    const magicianLog=game.journalPage({kind:'player',seat:2},{afterOffset:0,epoch:'initial',limit:100}).entries;
    expect(magicianLog.some(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='teamRecognition')).toBe(false);
    await run(game,{type:'enterDay'});
    expect(game.snapshot({kind:'player',seat:3},'p3' as AccountId).evilChat).toBeUndefined();
  }finally{game.close();}
});

it('retains seats and only delivers masked role/alignment tokens in Widow history',async()=>{
 const game=await setup({widow:true,noPoppy:true});
 try{
 await run(game,{type:'enterNight'});
 const displays=game.seatHistory(3,'p3' as AccountId).flatMap(entry=>entry.kind==='journal'&&entry.grimoire?[entry.grimoire]:[]);
 expect(displays).toHaveLength(1);expect(displays[0]).toHaveLength(7);
 expect(displays[0]![1]).toMatchObject({seat:2,role:null,alignment:null,perceivedRole:null});
 expect(displays[0]![3]).toMatchObject({seat:4,role:null,alignment:null,perceivedRole:null});
 expect(game.getStorytellerContext().players[1]?.role).toBe('magician');
 expect(game.getStorytellerContext().players[3]?.role).toBe('imp');
 expect(game.seatHistory(3,'another' as AccountId).some(entry=>entry.kind==='journal'&&entry.grimoire)).toBe(false);
 }finally{game.close();}
});

it('coalesces default and death-triggered first-night recognition after an early Poppy death',async()=>{
 const game=await setup({earlyDeath:true});
 try{await run(game,{type:'enterNight'});expect(recognition(game)).toHaveLength(2);
 expect(game.state.journal.entries.filter(entry=>entry.event.type==='information.received'&&entry.event.actualMessage.type==='demonBluffs')).toHaveLength(1);
 }finally{game.close();}
});
