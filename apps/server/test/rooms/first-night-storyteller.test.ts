import { expect, it } from 'vitest';
import { mezepheles, pixie, yaggababble } from '@ticktale/characters';
import type { DecisionId, GameId, RoomId, StorytellerQuestion } from '@ticktale/core';
import { projectQuestion } from '@ticktale/llm';
import { decisionSchema, requestPayloadSchemas } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot, mapJournalPage } from '../../src/application/rooms/view-mapper.js';

it('validates first-night secrets and Pixie rulings in the room, delivering only each recipient’s message', async () => {
  const registry = createTestRegistry();
  for (const role of [mezepheles, yaggababble, pixie]) registry.register(role);
  const roles = ['pixie', 'librarian', 'monk', 'mezepheles', 'yaggababble'];
  const roomId = '123456' as RoomId;
  const session = createGameSession({ roomId, gameId: 'first-night' as GameId, registry, random: createTestRandom() });
  const host = { kind: 'storyteller' } as const;
  const player = (seat: number) => ({ kind: 'player', seat } as const);
  const view = (viewer: Parameters<typeof session.snapshot>[0]) => mapGameSnapshot(session.snapshot(viewer))!;
  const answer = (decisionId: string, value: unknown) => {
    const payload = requestPayloadSchemas['decision.answer'].parse({ roomId, decisionId, answer: value });
    session.answer(payload.decisionId as DecisionId, payload.answer, true);
  };
  const next = async (roleId: string) => {
    await expect.poll(() => session.pending[0]?.kind).toBe('storyteller');
    const decision = view(host).decisions[0]!;
    expect(decision).toMatchObject({ roleId, canAnswer: true });
    for (const viewer of [player(1), player(4), player(5), { kind: 'spectator' } as const]) {
      expect(view(viewer).decisions).toEqual([]);
    }
    return decision;
  };
  let work: Promise<unknown> | undefined;
  try {
    await session.start({ gameId: session.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
    work = session.dispatch({ type: 'enterNight' }, host);
    for (const [roleId, maxLength, text] of [['mezepheles', 200, '雾凇'], ['yaggababble', 1000, '我再想想']] as const) {
      const decision = await next(roleId);
      expect(decision).toMatchObject({ type: 'textInput', textInput: { maxLength }, reference: { phraseKey: expect.any(String) } });
      expect(view(host).actionCards).toContainEqual(expect.objectContaining({ family: 'editor', decisionId: decision.id }));
      expect(decisionSchema.safeParse({ ...decision, kind: 'choose', ownerSeat: 1, reference: undefined }).success).toBe(false);
      expect(projectQuestion(session.pending[0]!.question as StorytellerQuestion).question)
        .toMatchObject({ type: 'freeform', reference: { answerType: 'string', maxLength } });
      for (const invalid of ['  ', '字'.repeat(maxLength + 1), { text }]) expect(() => answer(decision.id, invalid)).toThrow();
      expect(session.pending[0]?.id).toBe(decision.id);
      answer(decision.id, ` ${text} `);
    }
    const decision = await next('pixie');
    const plan = decision.informationPlan!.plan;
    expect(plan.actionId).toBe(decision.presentation!.actionId);
    const option = plan.options.find(option => option.message.type === 'roleInPlay' && option.message.role === 'monk')!;
    answer(decision.id, { planId: plan.id, revision: plan.revision, optionId: option.id });
    await work;

    await session.dispatch({ type: 'enterDay' }, host);
    const evidence = '我一直声称自己是僧侣';
    work = session.dispatch({ type: 'judgeMadness', target: 1, evidence, intentId: 'pixie-ruling' }, host);
    const ruling = await next('pixie');
    expect(ruling).toMatchObject({ type: 'booleanRuling', reference: { evidence, role: 'monk' } });
    expect(() => answer(ruling.id, 'false')).toThrow();
    answer(ruling.id, false);
    await work;

    for (const viewer of [player(1), player(2), player(4), player(5), { kind: 'spectator' } as const]) {
      const game = view(viewer);
      const { entries } = mapJournalPage(session.journalPage(viewer, { afterOffset: 0, limit: 100, epoch: game.journalEpoch }));
      const messages = entries.flatMap(({ event }) => event.type === 'information.received' && event.channel === 'ability' ? [event.actualMessage] : []);
      const seat = viewer.kind === 'player' ? viewer.seat : undefined;
      expect(messages).toEqual(seat === 1 ? [{ type: 'roleInPlay', role: 'monk' }]
        : seat === 4 ? [{ type: 'secretWord', word: '雾凇' }] : seat === 5 ? [{ type: 'secretPhrase', phrase: '我再想想' }] : []);
      const visible = JSON.stringify({ game, entries });
      expect(visible).not.toMatch(/phraseKey|registrationVariants|我一直声称自己是僧侣/);
      if (seat !== 4) expect(visible).not.toContain('雾凇');
      if (seat !== 5) expect(visible).not.toContain('我再想想');
    }
  } finally { session.close(); await work?.catch(() => {}); }
});
