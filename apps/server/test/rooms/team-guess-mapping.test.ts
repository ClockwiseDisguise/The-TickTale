import { expect,it } from 'vitest';
import type { GameId,RoomId } from '@ticktale/core';
import { gameSchema } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { alsaahir } from '@ticktale/characters';
import { createTestRegistry,createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { reviewDeclarationForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('keeps structured guessed teams through private review and public revealing without leaking the pending review',async()=>{
  let now=1000;
  const host={kind:'storyteller'} as const,owner={kind:'player',seat:2} as const;
  const registry=createTestRegistry(); registry.register(alsaahir);
  const game=createGameSession({roomId:'mapping-room' as RoomId,gameId:'mapping-game' as GameId,registry,random:createTestRandom(),manualProgression:true,now:()=>now});
  try {
    const roles=['alsaahir','librarian','investigator','poisoner','imp'];
    await game.start({gameId:game.gameId,script:{roles,minPlayers:5,maxPlayers:5},seats:roles.map((role,index)=>({seat:index+1,role})),options:{spectatorVisibility:'public'}});
    await game.dispatch({type:'enterNight'},host); await game.dispatch({type:'enterDay'},host);
    const claim={type:'teamGuess',guesses:[{target:4,team:'minion'},{target:5,team:'demon'}]} as const;
    const work=game.dispatch({type:'publicClaim',intentId:'typed-roster',claim},owner);
    void work.catch(()=>{});
    await expect.poll(()=>game.snapshot(host).pendingDeclarationReview?.id).toBe('typed-roster');
    const mapped=mapGameSnapshot(game.snapshot(host));
    expect(gameSchema.parse(mapped).pendingDeclarationReview?.claim).toEqual(claim);
    expect(mapGameSnapshot(game.snapshot(owner))?.pendingDeclarationReview?.claim).toEqual(claim);
    expect(mapGameSnapshot(game.snapshot({kind:'player',seat:3}))?.pendingDeclarationReview).toBeUndefined();
    expect(mapGameSnapshot(game.snapshot({kind:'spectator'}))?.pendingDeclarationReview).toBeUndefined();
    await reviewDeclarationForTest(game);
    await expect.poll(()=>game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    for(const viewer of [host,owner,{kind:'player',seat:3} as const,{kind:'spectator'} as const]) {
      const current=mapGameSnapshot(game.snapshot(viewer));
      expect(current?.declarationPresentation).toMatchObject({stage:'revealing',claim});
      expect(current?.declarationPresentation).not.toHaveProperty('resultText');
      expect(current?.pendingDeclarationReview).toBeUndefined();
    }
    expect(mapGameSnapshot({...game.snapshot(host),view:null})?.declarationPresentation?.claim).toEqual(claim);
    now=game.snapshot(host).declarationPresentation!.revealAt; game.tick(); await work;
    expect(mapGameSnapshot(game.snapshot({kind:'spectator'}))?.declarationPresentation).toMatchObject({stage:'revealed',claim});
    expect(game.state.status).not.toBe('ended');
  } finally {game.close();}
});
