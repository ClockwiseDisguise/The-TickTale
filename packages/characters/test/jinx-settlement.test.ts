import { expect, it, vi } from 'vitest';
import { createDayBus, createDayPolicies, evaluateWinCondition, runVoting, type CharacterPlugin } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { executeSeat } from '../../core/src/day/execution.js';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { officialInteractions } from '../src/interactions/index.js';
import { alHadikhia } from '../src/demons/al-hadikhia.js';
import { legion } from '../src/demons/legion.js';
import { leviathan } from '../src/demons/leviathan.js';
import { lleech } from '../src/demons/lleech.js';
import { mastermind } from '../src/minions/mastermind.js';
import { organGrinder } from '../src/minions/organ-grinder.js';
import { pitHag } from '../src/minions/pit-hag.js';
import { butler } from '../src/outsiders/butler.js';
import { hatter } from '../src/outsiders/hatter.js';
import { heretic } from '../src/outsiders/heretic.js';
import { politician } from '../src/outsiders/politician.js';
import { grandmother } from '../src/townsfolk/grandmother.js';
import { monk } from '../src/townsfolk/monk.js';
import { mayor } from '../src/townsfolk/mayor.js';
import { soldier } from '../src/townsfolk/soldier.js';
import { creationCandidates } from '../src/interactions/leviathan/creation.js';
import { boffinGoodCandidates } from '../src/interactions/boffin/ability-policy.js';
import { boffin } from '../src/minions/boffin.js';
import { villageIdiot } from '../src/townsfolk/village-idiot.js';

const town: CharacterPlugin = {id: 'town', team: 'townsfolk', hooks: {}};
const survivor: CharacterPlugin = {id: 'survivor', team: 'townsfolk', hooks: {passive: {deathImmunity: () => true}}};

function table(roles: CharacterPlugin[], answers: unknown[] = []) {
  const registry = makeRegistry([...new Set([...roles, town, heretic, leviathan, mastermind])]);
  Object.assign(registry, {interactions: officialInteractions});
  const state = testState('day', 1, roles.map(({id, team}, index) => testPlayer(index + 1, {
    role: id, alignment: team === 'demon' || team === 'minion' ? 'evil' : 'good',
  })));
  const gateway = createStubDecisionGateway(answers, {autoConfirm: true});
  const open = vi.spyOn(gateway, 'open');
  const host = createTestHost(state, registry, gateway);
  const deps = {registry, ...host.factory};
  const bus = createDayBus(state, deps);
  const player = (seat: number) => state.players[seat - 1]!;
  const ctx = (seat: number) => host.factory.buildContext(player(seat));
  const night = (seat: number) => {
    state.phase = 'night';
    return host.factory.buildNightContext({owner: player(seat), role: player(seat).role, nightNumber: state.dayNumber + 1,
      night: {insert() {}, suppress() {}, suppressWake() {}, awaken() {}}});
  };
  const execute = (seat: number, nominator?: number) => executeSeat(state, seat, {registry, bus, deathResolver: host.deathResolver}, nominator);
  const verdict = (trigger: 'execution' | 'dusk' | 'dawn' | 'ability') => evaluateWinCondition(state, deps, {trigger});
  const vote = () => runVoting(state, {nominator: 3, nominee: 6}, {
    bus, gateway, policies: createDayPolicies(state, registry, host.factory),
  });
  return {state, bus, player, ctx, night, execute, verdict, open, vote};
}

it.each([
  {butlerSeat: 1, masterVotes: false}, {butlerSeat: 2, masterVotes: false},
  {butlerSeat: 1, masterVotes: true}, {butlerSeat: 2, masterVotes: true},
])('Legion checks the settled blind Butler vote (seat $butlerSeat, master votes $masterVotes)', async ({butlerSeat, masterVotes}) => {
  // 三张军团票恰好达到门槛。5 号街头风琴手是主人，管家是唯一举手的善良玩家。
  const first = butlerSeat === 1 ? [butler, legion] : [legion, butler];
  const h = table([...first, legion, legion, organGrinder, town],
    [[5], ...[1, 1, 1, 1, Number(masterVotes), 0].map(votes => ({votes}))]);
  await butler.hooks.onNight!(h.night(butlerSeat));
  h.state.phase = 'day';
  const result = await h.vote();
  expect(result).toMatchObject({visibility: 'blind', threshold: 3, votes: masterVotes ? 5 : 0,
    invalidated: !masterVotes, result: masterVotes ? 'passed' : 'rejected'});
  const rules = h.state.journal.entries.filter(({event}) => event.type === 'rule.applied' && event.abilityKey === 'voteSettlement');
  expect(rules.map(({event}) => event.type === 'rule.applied' && event.rule))
    .toEqual(masterVotes ? [] : ['ballotAdjusted', 'nominationInvalidated']);
  expect(rules.every(entry => entry.audience.kind === 'truth')).toBe(true);
});

it('ignores a raw but unspendable ghost hand from a blind Butler’s master', async () => {
  const h = table([butler, town, town, town, legion], [[2]]);
  await butler.hooks.onNight!(h.night(1));
  h.state.phase = 'day';
  h.player(2).alive = false;
  const ballots = [{voter: h.player(1), votes: 1}];
  await h.bus.settleVotes({nominator: h.player(3), nominee: h.player(4), visibility: 'blind', ballots,
    rawBallots: [...ballots, {voter: h.player(2), votes: 1}]});
  expect(ballots[0]!.votes).toBe(0);
});

it.each([true, false])('Legion only asks once for a decisive Politician vote (other good vote=%s)', async certain => {
  const h = table([legion, legion, legion, politician, town], certain ? [] : [{alignment: 'evil'}]);
  const ballots = [4, 1, ...(certain ? [5] : [])].map(seat => ({voter: h.player(seat), votes: 1}));
  expect(await h.bus.settleVotes({nominator: h.player(1), nominee: h.player(2), ballots})).toBe(!certain);
  expect(h.open).toHaveBeenCalledTimes(certain ? 0 : 1);
  if (!certain) expect(h.open.mock.calls[0]![0].question).toMatchObject({prompt: expect.stringContaining('军团')});
  expect(h.player(4).alignment).toBe('good');
});

it.each([pitHag, hatter])('limits $id to creating Leviathan through day five, including server checks', async source => {
  const h = table([source, town, town, town, town]);
  h.state.dayNumber = 4;
  expect(creationCandidates(h.night(1)).map(role => role.id)).toContain('leviathan');
  h.state.dayNumber = 5;
  h.state.phase = 'day';
  expect(h.ctx(1).interactions.allowsRoleChange(h.player(2), 'leviathan')).toBe(true);
  expect(creationCandidates(h.night(1)).map(role => role.id)).not.toContain('leviathan');
  await expect(h.ctx(1).changeRole(h.player(2), 'leviathan')).rejects.toThrow();
  expect(h.player(2).role).toBe('town');
});

it('does not leak a forbidden Heretic through retries or throw during Pit-Hag resolution', async () => {
  const h = table([pitHag, town, town, town, town], [[2], 'heretic']);
  await pitHag.hooks.onNight!(h.night(1));
  expect(h.player(2).role).toBe('town');
  expect(h.open.mock.calls.filter(([request]) => request.kind === 'choose')).toHaveLength(2);
});

it('uses the last Village Idiot token for a Boffin grant or a Pit-Hag creation only once', async () => {
  const h = table([boffin, pitHag, villageIdiot, villageIdiot, leviathan, town], [[3]]);
  const mayCreate = () => h.ctx(2).interactions.allowsDuplicateRole({target: h.player(6), role: 'villageidiot'});
  expect(boffinGoodCandidates(h.ctx(1)).map(role => role.id)).toContain('villageidiot');
  expect(mayCreate()).toBe(true);
  await h.ctx(1).grantAbility!({seat: 5, role: 'villageidiot'});
  expect(mayCreate()).toBe(false);
  expect(boffinGoodCandidates(h.ctx(1)).map(role => role.id)).not.toContain('villageidiot');
});

it('does not award the Soldier nomination win to an impaired Leviathan', async () => {
  const h = table([leviathan, soldier, town, town, town]);
  await h.ctx(3).update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});});
  await h.execute(2, 1);
  expect((await h.verdict('execution')).verdict).toBeNull();
});

it.each([2, 3])('checks the actual protection day, including execution without death on day %i', async day => {
  const h = table([leviathan, monk, survivor, grandmother, town], [[3]]);
  await monk.hooks.onNight!(h.night(2));
  h.state.phase = 'day'; h.state.dayNumber = day;
  await h.bus.emit({type: 'dawn'});
  await h.ctx(4).update(draft => {draft.state.grandmother = {seat: 3};});
  expect((await h.execute(3, 1)).died).toBe(false);
  expect((await h.verdict('execution')).verdict?.winner).toBe(day === 2 ? 'good' : undefined);
});

it('an execution without death prevents the fifth-day Mayor win', async () => {
  const h = table([leviathan, mayor, survivor, town, town]);
  h.state.dayNumber = 5;
  expect((await h.execute(3, 4)).died).toBe(false);
  expect((await h.verdict('dusk')).verdict?.winner).toBe('evil');
});

it('a silenced Mastermind cannot keep a Lleech alive', async () => {
  const h = table([lleech, town, town, mastermind, town], [[2]]);
  await lleech.hooks.onFirstNight!(h.night(1));
  h.state.phase = 'day';
  await h.ctx(3).silenceAbility(h.player(4));
  await h.execute(2);
  expect(h.player(1).alive).toBe(false);
});

it('replacing and restoring the Mastermind at the same seat cannot inherit the extra day', async () => {
  const h = table([lleech, town, town, mastermind, town], [[2]]);
  await lleech.hooks.onFirstNight!(h.night(1));
  h.state.phase = 'day';
  await h.execute(2);
  expect((await h.verdict('execution')).deferred).toBe(true);
  await h.ctx(3).changeRole(h.player(4), 'town');
  await h.ctx(3).changeRole(h.player(4), 'mastermind');
  expect((await h.verdict('ability')).verdict?.winner).toBe('good');
});

it('does not transfer a pending trial to a new Al-Hadikhia instance at the same seat', async () => {
  const h = table([alHadikhia, mastermind, town, town, town]);
  await h.execute(1, 3);
  expect((await h.verdict('execution')).deferred).toBe(true);
  await h.ctx(3).changeRole(h.player(1), 'town');
  await h.ctx(3).changeRole(h.player(1), 'alhadikhia');
  await alHadikhia.hooks.onNight!(h.night(1));
  expect(h.open).not.toHaveBeenCalled();
  expect((await h.verdict('dawn')).deferred).toBe(false);
});

it.each([true, false])('keeps trial candidates and sealed answers private (three good=%s)', async qualified => {
  const h = table([alHadikhia, mastermind, town, town, town], [[3, 4, qualified ? 5 : 2], 'live', 'live', 'live']);
  await h.execute(1, 3);
  await alHadikhia.hooks.onNight!(h.night(1));
  const questions = h.open.mock.calls.map(([request]) => request.question as {prompt?: string});
  expect(questions[0]).toMatchObject({candidates: [1, 2, 3, 4, 5].map(seat => ({seat}))});
  expect(questions.filter(q => q.prompt === '选择生或死')).toHaveLength(3);
  expect(questions.some(q => q.prompt?.includes('主谋'))).toBe(false);
  expect((await h.verdict('dawn')).verdict?.winner).toBe(qualified ? 'evil' : 'good');
  expect(h.state.players.filter(p => !p.alive).map(p => p.seat)).toEqual([1]);
});
