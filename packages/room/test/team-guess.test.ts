import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { alsaahir } from '../../characters/src/townsfolk/alsaahir.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
import { reviewDeclarationForTest } from './day-test-helpers.js';

const host = { kind: 'storyteller' } as const;
const actor = (seat: number) => ({ kind: 'player', seat } as const);
const guesses = [{target:4,team:'minion'},{target:5,team:'demon'}] as const;
const claim = (intentId: string) => ({ type:'publicClaim',intentId,claim:{type:'teamGuess',guesses} } as const);
const clocks = new WeakMap<ReturnType<typeof createGameSession>, () => void>();
async function publish(game: ReturnType<typeof createGameSession>) {
  await expect.poll(()=>game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
  clocks.get(game)!(); game.tick();
}
async function room() {
  let now=1000;
  const registry=createTestRegistry(); registry.register(alsaahir);
  const game=createGameSession({roomId:'team-room' as RoomId,gameId:'team-game' as GameId,registry,random:createTestRandom(),manualProgression:true,now:()=>now});
  clocks.set(game,()=>{now+=2250;});
  const roles=['alsaahir','librarian','investigator','poisoner','imp'];
  await game.start({gameId:game.gameId,script:{roles,minPlayers:5,maxPlayers:5},seats:roles.map((role,index)=>({seat:index+1,role})),options:{spectatorVisibility:'public'}});
  await game.dispatch({type:'enterNight'},host); await game.dispatch({type:'enterDay'},host);
  return game;
}

it('accepts the same structured performance for a pretender, then lets only the actual plugin win',async()=>{
  const game=await room();
  try {
    const fake=game.dispatch(claim('fake'),actor(2));
    const pending=await reviewDeclarationForTest(game);
    expect(pending.claim).toEqual({type:'teamGuess',guesses:[{target:{seat:4,alive:true},team:'minion'},{target:{seat:5,alive:true},team:'demon'}]});
    await publish(game); await fake;
    expect(game.state.status).not.toBe('ended');
    expect(game.snapshot(actor(2)).usedDeclarationsToday).toContain('teamGuess');
    const action=game.dispatch(claim('real'),actor(1));
    await reviewDeclarationForTest(game); await publish(game); await action;
    expect(game.state.verdict).toMatchObject({winner:'good',reason:'alsaahir-correct-guess'});
    const entries=game.journalPage({kind:'spectator'},{afterOffset:0,epoch:game.snapshot({kind:'spectator'}).journalEpoch,limit:100}).entries;
    expect(entries.filter(entry=>entry.event.type==='public.claim')).toHaveLength(2);
    expect(entries.find(entry=>entry.event.type==='public.claim')!.event).toMatchObject({claim:{type:'teamGuess',guesses:[{target:{seat:4},team:'minion'},{target:{seat:5},team:'demon'}]}});
  } finally {game.close();}
});

it('binds replay to guessed types as well as seats, including rejected performances',async()=>{
  const game=await room();
  try {
    const command=claim('once');
    const work=game.dispatch(command,actor(2));
    await reviewDeclarationForTest(game,false); await work;
    await game.dispatch(command,actor(2));
    await expect(game.dispatch({...command,claim:{type:'teamGuess',guesses:[{target:4,team:'demon'},{target:5,team:'minion'}]}},actor(2))).rejects.toThrow();
    await expect(game.dispatch(claim('again'),actor(2))).rejects.toThrow();
    expect(game.state.journal.entries.filter(entry=>entry.event.type==='public.claim')).toEqual([]);
  } finally {game.close();}
});

it('rejects duplicate targets without opening a review or consuming a valid public opportunity',async()=>{
  const game=await room();
  try {
    await expect(game.dispatch({type:'publicClaim',intentId:'duplicate',claim:{type:'teamGuess',guesses:[{target:4,team:'minion'},{target:4,team:'demon'}]}},actor(2))).rejects.toThrow();
    expect(game.snapshot(host).pendingDeclarationReview).toBeUndefined();
    const work=game.dispatch(claim('valid'),actor(2));
    await reviewDeclarationForTest(game); await publish(game); await work;
    expect(game.state.status).not.toBe('ended');
  } finally {game.close();}
});
