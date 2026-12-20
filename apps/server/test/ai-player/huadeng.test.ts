import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { journalEntriesFor, type AccountId, type GameId, type RoomId } from '@ticktale/core';
import { parseDecisionAnswer } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it.each([
  { role: 'zhen', chosen: [3,5,2], watch: 2 },
  { role: 'banxian', chosen: [3,5,4], watch: 1 },
])('实房首夜含 $role，AI 多选保序、方士密选、引路人不泄露命中依据', async ({role, chosen, watch}) => {
  const roles = ['dianyuzhang','fangshi','yinluren',role,'assassin'];
  const gameId = 'huadeng-room' as GameId;
  const host = { kind: 'storyteller' } as const;
  const player = (seat: number) => ({ kind: 'player' as const, seat });
  const members = roles.map((_, i) => ({ seat: i + 1, accountId: ('p' + (i + 1)) as AccountId }));
  const game = createGameSession({ roomId: '100008' as RoomId, gameId, registry: createOfficialRegistry(), members,
    random: createTestRandom(), confirmRoutineActions: false, manualProgression: true });
  const read = (seat: number) => mapGameSnapshot(game.snapshot(player(seat), members[seat - 1]!.accountId))!;
  const plan = (seat: number) => planPlayerActions({room:{status:'playing'},setup:{},game:read(seat)} as SnapshotDto,false,0)[0]!;
  const answer = (seat: number, raw: unknown) => {
    const p = plan(seat);
    const cmd = actionCommand(p, parseDecisionAnswer(raw, p.task), 'ai');
    if (cmd.type !== 'decision.answer') throw Error('expected answer');
    const pending = game.pending.find(d => d.id === cmd.decisionId);
    if (!pending) throw Error('unknown pending decision');
    game.answer(pending.id, cmd.answer);
  };
  await game.start({ gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'choosePlayers',min:1,max:3});
    expect(() => answer(1,{kind:'choosePlayers',seats:[]})).toThrow();
    answer(1,{kind:'choosePlayers',seats:chosen});
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(2);
    expect(plan(2).task).toMatchObject({kind:'ability',allowSkip:false});
    expect(() => answer(2,{kind:'ability',optionId:'0'})).toThrow();
    answer(2,{kind:'ability',optionId:'3'});
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(3);
    game.syncMembers(members.slice(1));
    game.syncMembers(members);
    const own = journalEntriesFor(game.state.journal,player(1));
    expect(own.map(e => e.event)).toContainEqual(expect.objectContaining({type:'choice.made',selection:{seats:chosen}}));
    if (role === 'banxian') {
      expect(journalEntriesFor(game.state.journal,host).map(e => e.event)).toContainEqual(
        expect.objectContaining({ rule: 'choiceRedirected', targetSeat: 4, redirect: expect.objectContaining({ seat: 1 }) }));
      for (const { seat, accountId } of members)
        expect(JSON.stringify([read(seat).actionCards, game.seatHistory(seat, accountId)])).not.toContain('choiceRedirected');
    }
    expect(plan(3).task).toMatchObject({kind:'choosePlayers',min:1,max:3,candidates:[1,2,4,5]});
    expect(() => answer(3,{kind:'choosePlayers',seats:[]})).toThrow();
    answer(3,{kind:'choosePlayers',seats:[watch]});
    await expect.poll(() => mapGameSnapshot(game.snapshot(host))!.decisions[0]?.type).toBe('informationPlan');
    const decision = mapGameSnapshot(game.snapshot(host))!.decisions[0]!;
    const info = decision.informationPlan!.plan;
    expect(info.options[0]!.message).toEqual({type:'yinlurenHit',yes:true});
    game.answer(game.pending[0]!.id, {planId:info.id,revision:info.revision,optionId:info.options[0]!.id});
    await night;
    const seen = journalEntriesFor(game.state.journal,player(3)).map(e => e.event);
    expect(seen).toContainEqual(expect.objectContaining({type:'information.received',actualMessage:{type:'yinlurenHit',yes:true}}));
    expect(JSON.stringify(seen)).not.toMatch(/ruling\.made|attack\.declared|group-choice\.resolved|choiceRedirected/);
    expect(JSON.stringify(seen)).not.toContain(JSON.stringify(chosen));
  } finally { game.close(); await night.catch(() => {}); }
});

it('鸩与暴君奖励夜允许 AI 保留能力或空选，禁止重复和越界', () => {
  const role = {kind:'chooseRole', candidates:['monk'],allowSkip:true} as const;
  const bonus = {kind:'choosePlayers',min:0,max:2,candidates:[1,2,3]} as const;
  expect(parseDecisionAnswer(defaultAnswer(role),role)).toEqual({kind:'chooseRole',roleId:null});
  expect(parseDecisionAnswer(defaultAnswer(bonus),bonus)).toEqual({kind:'choosePlayers',seats:[]});
  expect(() => parseDecisionAnswer({kind:'choosePlayers',seats:[1,1]},bonus)).toThrow();
  expect(() => parseDecisionAnswer({kind:'choosePlayers',seats:[1,2,3]},bonus)).toThrow();
});
