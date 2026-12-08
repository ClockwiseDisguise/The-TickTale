import {expect, it} from 'vitest';
import type {GameId, RoomId} from '@ticktale/core';
import {banshee} from '../../characters/src/townsfolk/banshee.js';
import {golem} from '../../characters/src/outsiders/golem.js';
import {vizier} from '../../characters/src/minions/vizier.js';
import {createGameSession, type GameSession} from '../src/game-session.js';
import {createTestRandom, createTestRegistry} from './test-kit.js';
import {nominateForTest} from './day-test-helpers.js';

const host = {kind: 'storyteller'} as const;
const observer = {kind: 'spectator'} as const;
const ghost = {kind: 'player', seat: 1} as const;
async function setup(kind: 'banshee' | 'golem' | 'vizier', pauseNight = false) {
  const registry = createTestRegistry(); registry.register(banshee); registry.register(golem); registry.register(vizier);
  const roles = kind === 'banshee' ? ['banshee', 'washerwoman', 'librarian', 'poisoner', 'imp']
    : kind === 'vizier' ? ['washerwoman', 'librarian', 'investigator', 'vizier', 'imp'] : ['golem', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  if (kind === 'banshee') registry.register({id: 'imp', team: 'demon', firstNightOrder: 10, hooks: {
    onFirstNight: async ctx => {await ctx.kill(ctx.players[0]!);},
  }});
  if (pauseNight) registry.register({id: 'washerwoman', team: 'townsfolk', firstNightOrder: 300, hooks: {
    onFirstNight: async ctx => {await ctx.choose.player({prompt: 'hold the night', candidates: [ctx.self]});},
  }});
  const game = createGameSession({roomId: 'phase3-role-chain' as RoomId, gameId: 'phase3-role-chain' as GameId,
    registry, random: createTestRandom(), manualProgression: true, deliveryDelay: {minSeconds: 0, maxSeconds: 0}});
  await game.start({gameId: game.gameId, script: {roles, minPlayers: roles.length, maxPlayers: roles.length},
    seats: roles.map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  return game;
}
async function beginVote(game: GameSession, nominee: number) {
  let failure: unknown;
  const nomination = game.dispatch({type: 'nominate', nominee}, ghost); void nomination.catch(error => {failure = error;});
  await expect.poll(() => failure || game.pending.find(point => (point.question as {prompt?: string}).prompt === '确认受理本次提名')).toBeTruthy();
  if (failure) await nomination;
  game.answer(game.pending.find(point => (point.question as {prompt?: string}).prompt === '确认受理本次提名')!.id, {confirmed: true}, true);
  await nomination;
  const operation = game.dispatch({type: 'startVote'}, host); void operation.catch(() => {});
  await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
  return {vote: game.snapshot(host).voting!, operation};
}
it('publishes a real Banshee activation during the unfinished night operation', async () => {
  const game = await setup('banshee', true); const night = game.dispatch({type: 'enterNight'}, host); void night.catch(() => {});
  try {
    await expect.poll(() => game.pending.some(point => point.ownerSeat === 2)).toBe(true);
    expect(game.snapshot(observer).busy).toBe(true);
    expect(game.snapshot(observer).view!.players.find(player => player.seat === 1)!.alive).toBe(false);
    const snapshot = game.snapshot(observer);
    const entries = game.journalPage(observer, {afterOffset: 0, epoch: snapshot.journalEpoch, limit: 500}).entries;
    expect(entries.some(entry => entry.event.type === 'ability.announced' && entry.event.fact?.key === 'banshee.activation')).toBe(true);
    game.answer(game.pending.find(point => point.ownerSeat === 2)!.id, [2]); await night;
  } finally {game.close(); await night.catch(() => {});}
});
it('a real activated Banshee nominates twice and votes twice without consuming its ghost token', async () => {
  const game = await setup('banshee');
  try {
    await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host); await game.dispatch({type: 'nominations'}, host);
    for (const nominee of [3, 4]) {
      const {vote, operation} = await beginVote(game, nominee);
      game.setVote(1, vote.id, true, false, 2);
      for (const _seat of vote.order) game.advanceVote(vote.id);
      await operation;
      expect(game.state.dayState.nominations.at(-1)?.votes).toBe(2);
      expect(game.state.players[0]!.votes).toBe(1);
    }
    await expect(game.dispatch({type: 'nominate', nominee: 2}, ghost)).rejects.toThrow();
  } finally {game.close();}
});
it('a real Golem nomination kills without executing and keeps its public lifetime obligation next day', async () => {
  const game = await setup('golem');
  try {
    await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host); await game.dispatch({type: 'nominations'}, host);
    const {vote, operation} = await beginVote(game, 2);
    expect(game.state.players[1]!.alive).toBe(false); expect(game.state.dayState.executedToday).toBe(false);
    expect(game.snapshot(observer).view!.players.find(player => player.seat === 2)!.alive).toBe(false);
    for (const _seat of vote.order) game.advanceVote(vote.id); await operation;
    await game.dispatch({type: 'endDay'}, host); await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host); await game.dispatch({type: 'nominations'}, host);
    await expect(game.dispatch({type: 'nominate', nominee: 3}, ghost)).rejects.toThrow();
  } finally {game.close();}
});
it('a real Vizier answers its post-ballot window and leaves the room day complete after forced execution', async () => {
  const game = await setup('vizier'); let operation: Promise<unknown> | undefined;
  try {
    await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host); await game.dispatch({type: 'nominations'}, host);
    const ballot = await beginVote(game, 3); operation = ballot.operation;
    game.setVote(1, ballot.vote.id, true, false);
    for (const _seat of ballot.vote.order) game.advanceVote(ballot.vote.id);
    await expect.poll(() => game.pending.some(point => point.kind === 'choose' && point.ownerSeat === 4)).toBe(true);
    const point = game.pending.find(point => point.kind === 'choose' && point.ownerSeat === 4)!;
    expect(game.snapshot({kind: 'player', seat: 4}).decisions.some(choice => choice.decision.id === point.id && choice.canAnswer)).toBe(true);
    game.answer(point.id, [3]); await operation;
    expect(game.state.players[2]!.alive).toBe(false); expect(game.state.dayState.executedToday).toBe(true);
    expect(game.snapshot(observer).dayStage).toBe('complete');
  } finally {game.close(); await operation?.catch(() => {});}
});
it('a Golem nomination that leaves only two alive ends the room before any ballot', async () => {
  const game = await setup('golem');
  try {
    await game.dispatch({type: 'enterNight'}, host); await game.dispatch({type: 'enterDay'}, host); await game.dispatch({type: 'nominations'}, host);
    for (const target of [3, 4, 5]) await game.dispatch({type: 'storytellerKill', target}, host);
    expect(game.state.players.filter(player => player.alive)).toHaveLength(3);
    await nominateForTest(game, {type: 'nominate', nominee: 2}, ghost);
    expect(game.state.status).toBe('ended'); expect(game.state.verdict?.winner).toBe('evil');
    expect(game.snapshot(observer).voting).toBeNull();
    await expect(game.dispatch({type: 'startVote'}, host)).rejects.toThrow();
  } finally {game.close();}
});
