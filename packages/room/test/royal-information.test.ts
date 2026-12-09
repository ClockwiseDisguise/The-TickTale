import { expect, it } from 'vitest';
import type { GameId, GameInformation, GameViewer, RoomId } from '@ticktale/core';
import { king } from '../../characters/src/townsfolk/king.js';
import { choirboy } from '../../characters/src/townsfolk/choirboy.js';
import { imp } from '../../characters/src/demons/imp.js';
import { createGameSession, type GameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
const kingViewer = { kind: 'player', seat: 1 } as const;
const choirboyViewer = { kind: 'player', seat: 2 } as const;
const demonViewer = { kind: 'player', seat: 5 } as const;
const spectator = { kind: 'spectator' } as const;
const players = [1, 2, 3, 4, 5].map(seat => ({ kind: 'player', seat }) as const);
const roles = ['king', 'choirboy', 'soldier', 'poisoner', 'imp'];

function receipts(game: GameSession, viewer: GameViewer, type: GameInformation['type']) {
  return game.journalPage(viewer, {
    afterOffset: 0, epoch: game.snapshot(viewer).journalEpoch, limit: 500,
  }).entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === type);
}

async function room() {
  const registry = createTestRegistry();
  registry.register(king);
  registry.register(choirboy);
  // Keep the real Imp attack, confirmation and death pipeline; omit its unrelated setup information.
  registry.register({ ...imp, hooks: { onNight: imp.hooks.onNight } });
  const boundaries = new Map<number, ReturnType<typeof receipts>>();
  registry.register({ id: 'soldier', team: 'townsfolk', hooks: {
    onNightSchedule: view => view.nightNumber === 1 ? [] : [237, 239].map(order => ({
      order, action: async () => { boundaries.set(order, receipts(game, choirboyViewer, 'choirboyDemon')); },
    })),
  } });
  const game = createGameSession({
    roomId: 'royal-room' as RoomId, gameId: 'royal-game' as GameId,
    registry, random: createTestRandom(), manualProgression: true,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
  });
  try {
    await game.start({
      gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })),
      options: { spectatorVisibility: 'public' },
    });
    return { game, boundaries };
  } catch (error) { game.close(); throw error; }
}

async function pending(game: GameSession) {
  await expect.poll(() => game.pending.length).toBe(1);
  return game.pending[0]!;
}

async function firstNight(game: GameSession) {
  const work = game.dispatch({type:'enterNight'},host);
  void work.catch(()=>{});
  const confirmation=await pending(game);
  expect(confirmation).toMatchObject({kind:'storyteller',question:{roleId:'king',form:{type:'confirmation'}}});
  expect(receipts(game,demonViewer,'kingKnown')).toEqual([]);
  game.answer(confirmation.id,{confirmed:true},true);
  await work;
}

async function chooseImpTarget(game: GameSession, target: number) {
  const choice = await pending(game);
  expect(choice).toMatchObject({ kind: 'choose', ownerSeat: 5, question: { roleId: 'imp', type: 'choosePlayer' } });
  game.answer(choice.id, [target]);
  const confirmation = await pending(game);
  expect(confirmation).toMatchObject({ kind: 'storyteller', question: {
    roleId: 'imp', form: { type: 'confirmation' },
  } });
  game.answer(confirmation.id, { confirmed: true }, true);
}

it('真实房间仅恶魔与说书人收到国王身份，国王、其他玩家与观众均不可见', async () => {
  const { game } = await room();
  try {
    await firstNight(game);
    const expected = { audience: { kind: 'seat', seat: 5 }, event: {
      type: 'information.received', recipientSeat: 5, channel: 'ability',
      actualMessage: { type: 'kingKnown', player: { seat: 1 } },
    } };
    expect(receipts(game, demonViewer, 'kingKnown')).toMatchObject([expected]);
    expect(receipts(game, demonViewer, 'kingKnown')[0]!.event).toEqual(expected.event);
    expect(receipts(game, host, 'kingKnown')).toMatchObject([expected]);
    for (const viewer of [...players.filter(player => player.seat !== 5), spectator]) {
      expect(receipts(game, viewer, 'kingKnown')).toEqual([]);
      expect(JSON.stringify(game.snapshot(viewer))).not.toContain('kingKnown');
    }
    await game.dispatch({ type: 'enterDay' }, host);
    expect(receipts(game, demonViewer, 'kingKnown')).toHaveLength(1);
    expect(receipts(game, choirboyViewer, 'kingKnown')).toEqual([]);
    expect(receipts(game, spectator, 'kingKnown')).toEqual([]);
  } finally { game.close(); }
});

it('真实恶魔杀死国王后在238夜序告知唱诗男孩，回执仅本人和说书人可见', async () => {
  const { game, boundaries } = await room();
  let night: Promise<unknown> | undefined;
  try {
    await firstNight(game);
    await game.dispatch({ type: 'enterDay' }, host);
    night = game.dispatch({ type: 'enterNight' }, host);
    void night.catch(() => {});
    await chooseImpTarget(game, 1);
    const information = await pending(game);
    expect(information).toMatchObject({ kind: 'storyteller', question: {
      actorSeat: 2, roleId: 'choirboy', form: {
        type: 'informationPlan', plan: {options:[{message:{type:'choirboyDemon',player:{seat:5}}}]},
      },
    } });
    expect(boundaries.get(237)).toEqual([]);
    for (const viewer of [...players, spectator]) {
      expect(receipts(game, viewer, 'choirboyDemon')).toEqual([]);
      expect(JSON.stringify(game.snapshot(viewer))).not.toContain('choirboyDemon');
    }
    const form=(information.question as {form:import('@ticktale/core').InformationPlanForm}).form;
    game.answer(information.id, {planId:form.plan.id,revision:form.plan.revision,optionId:form.plan.options[0]!.id}, true);
    await night;
    const expected = { audience: { kind: 'seat', seat: 2 }, event: {
      type: 'information.received', recipientSeat: 2, channel: 'ability', displayRole: 'choirboy',
      actualMessage: { type: 'choirboyDemon', player: { seat: 5 } },
    } };
    expect(boundaries.get(239)).toMatchObject([expected]);
    expect(receipts(game, choirboyViewer, 'choirboyDemon')).toMatchObject([expected]);
    expect(receipts(game, choirboyViewer, 'choirboyDemon')[0]!.event).toEqual(expected.event);
    expect(receipts(game, host, 'choirboyDemon')).toMatchObject([expected]);
    expect(game.snapshot(host).view!.players[0]!.alive).toBe(false);
    for (const viewer of [...players.filter(player => player.seat !== 2), spectator]) {
      expect(receipts(game, viewer, 'choirboyDemon')).toEqual([]);
      expect(JSON.stringify(game.snapshot(viewer))).not.toContain('choirboyDemon');
    }
    await game.dispatch({ type: 'enterDay' }, host);
    expect(game.snapshot(kingViewer).view!.players[0]!.alive).toBe(false);
    expect(receipts(game, choirboyViewer, 'choirboyDemon')).toHaveLength(1);
    for (const viewer of [...players.filter(player => player.seat !== 2), spectator]) {
      expect(receipts(game, viewer, 'choirboyDemon')).toEqual([]);
    }
  } finally { game.close(); await night?.catch(() => {}); }
});

it('真实房间由说书人杀死国王不会给唱诗男孩恶魔信息', async () => {
  const { game, boundaries } = await room();
  let night: Promise<unknown> | undefined;
  try {
    await firstNight(game);
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    night = game.dispatch({ type: 'enterNight' }, host);
    void night.catch(() => {});
    await chooseImpTarget(game, 4);
    await night;
    expect(boundaries.get(237)).toEqual([]);
    expect(boundaries.get(239)).toEqual([]);
    for (const viewer of [host, ...players, spectator]) {
      expect(receipts(game, viewer, 'choirboyDemon')).toEqual([]);
    }
  } finally { game.close(); await night?.catch(() => {}); }
});
