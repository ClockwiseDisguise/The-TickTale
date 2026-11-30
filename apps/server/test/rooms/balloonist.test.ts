import { expect, it } from 'vitest';
import { balloonist } from '@ticktale/characters';
import type { GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '@ticktale/room';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('keeps Balloonist candidate types private and delivers only the chosen player through a real room',async()=>{
  const registry=createTestRegistry();registry.register(balloonist);
  const session=createGameSession({roomId:'123456' as RoomId,gameId:'balloonist-room' as GameId,registry,random:createTestRandom()});
  const roles=['balloonist','washerwoman','librarian','investigator','monk','poisoner','imp'];
  const host={kind:'storyteller'} as const,owner={kind:'player',seat:1} as const,other={kind:'player',seat:2} as const;
  try{
    await session.start({gameId:'balloonist-room' as GameId,script:{roles,minPlayers:7,maxPlayers:7},seats:roles.map((role,i)=>({seat:i+1,role})),outsiderChoices:new Map([[1,0]]),options:{spectatorVisibility:'public'}});
    const night=session.dispatch({type:'enterNight'},host);
    await expect.poll(()=>session.pending[0]?.kind).toBe('storyteller');
    const decision=mapGameSnapshot(session.snapshot(host))!.decisions.find(d=>d.roleId==='balloonist')!;
    expect(decision).toMatchObject({type:'choosePlayer',candidates:[1,2,3,4,5,6,7],min:1,max:1,canAnswer:true});
    for(const viewer of [owner,other,{kind:'spectator'} as const])expect(mapGameSnapshot(session.snapshot(viewer))!.decisions).toEqual([]);
    session.answer(session.pending[0]!.id,[2],true);await night;
    const page=session.journalPage(owner,{afterOffset:0,limit:100,epoch:session.snapshot(owner).journalEpoch});
    expect(page.entries.filter(e=>e.event.type==='information.received'&&e.event.actualMessage.type==='balloonistPlayer').map(e=>e.event)).toEqual([{type:'information.received',recipientSeat:1,displayRole:'balloonist',channel:'ability',actualMessage:{type:'balloonistPlayer',player:{seat:2}}}]);
    const foreign=session.journalPage(other,{afterOffset:0,limit:100,epoch:session.snapshot(other).journalEpoch});
    expect(foreign.entries.some(e=>e.event.type==='information.received'&&e.event.actualMessage.type==='balloonistPlayer')).toBe(false);
  }finally{session.close();}
});
