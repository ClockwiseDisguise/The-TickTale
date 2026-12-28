import { expect, it } from 'vitest';
import { officialCharacters } from '@ticktale/characters';
import { privateForms, publicForms } from '@ticktale/characters/reference';
import { declarationCanInterrupt, declarationStages } from '@ticktale/core';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { DayStage, RoomSnapshot } from '../../src/features/game/model';
import { dayRole, ownDayAbilityKinds, seatDayAbilityKinds } from '../../src/features/game/day/DayAbilityCard';
import { canOpenPublicClaim, scriptPublicClaimRoles } from '../../src/features/game/day/PublicClaimModal';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot, setup } from '../fixtures/snapshots';

const stages: DayStage[] = ['chat', 'nominations', 'accepting', 'debate', 'vote', 'execution', 'complete'];
const policies = officialCharacters.flatMap(plugin => {
  const role = publicRoleDescription(plugin.id)!.id;
  const declarations = (plugin.dayAbilities?.declarations ?? []).map(def => ({
    role, id: def.id, claim: true, stages: stages.filter(stage =>
      stage === 'debate' || stage === 'vote' ? declarationCanInterrupt(def, stage) : declarationStages(def).includes(stage)),
  }));
  const visits = (plugin.dayAbilities?.visits ?? []).map(def => ({
    role, id: def.id, claim: false, stages: def.stages ?? ['chat', 'nominations', 'execution', 'complete'],
  }));
  return [...declarations, ...visits];
});

it.each(policies)('matches the registered windows for $id across player and live entry points', policy => {
  const { role, id, claim } = policy;
  const roleId = role === 'Damsel' ? 'Poisoner' : role === 'Shusheng' ? 'Imp' : role === 'Xizi' ? 'Legion' : role;
  const formula = id.split('-')[1];
  const masked = [...privateForms, ...publicForms].some(form => id === form);
  const dead = role === 'Moonchild' || role === 'Klutz' || id === 'publicAfterDeath';
  const base = playerSnapshot({ round: 1, phase: 'day', executedToday: true, myRole: { roleId, faction: 'good' },
    nomination: { actorId: 's2', targetId: 's1', order: [], cursor: 0, votes: {} },
    script: { ...setup.script, roles: [role, ...(formula ? [publicRoleDescription(formula)!.id] : [])] },
    dayAbilities: [{ role: formula ? role.toLowerCase() : id, epoch: 'first', remaining: 1,
      guessRole: formula ?? (role === 'Shusheng' ? id : undefined) },
      // Isolate this action from the independent daily guess.
      ...(masked ? [{ role: 'amnesiac', epoch: 'first', remaining: 0 }] : [])],
  });
  if (dead) {
    base.seats = base.seats.map(s => s.id === base.selfSeatId ? { ...s, alive: false } : s);
    base.dawn = { day: 1, deathIds: ['s1'] };
  }
  expect(scriptPublicClaimRoles(base)).toEqual(claim && !masked ? [role] : []);
  if (formula) {
    const spent = { ...base, dayStage: 'complete' as const, dayAbilities: [{ ...base.dayAbilities![0]!, remaining: 0 }] };
    expect(ownDayAbilityKinds(spent)).toEqual([]);
    expect(scriptPublicClaimRoles(spent)).toEqual([role]);
  }
  for (const dayStage of stages) {
    const snapshot: RoomSnapshot = { ...base, dayStage };
    const expected = policy.stages.includes(dayStage) ? [masked ? id : role] : [];
    expect(ownDayAbilityKinds(snapshot).map(dayRole), dayStage).toEqual(expected);
    expect(seatDayAbilityKinds({ ...snapshot, viewer: 'storyteller' }).map(dayRole), dayStage).toEqual(expected);
    for (const viewer of ['spectator', 'storyteller'] as const) {
      expect(ownDayAbilityKinds({ ...snapshot, viewer })).toEqual([]);
      expect(canOpenPublicClaim({ ...snapshot, viewer })).toBe(false);
    }
  }
});

it('keeps the script bluff available after permanent ability loss without offering an owned card', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', myRole: { roleId: 'Geling', faction: 'good' },
    script: { ...setup.script, roles: ['Geling'] } });
  const { journal } = base;
  expect(ownDayAbilityKinds(base)).toEqual(['Geling']);
  const loss = journalEntry(30, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    actualMessage: { type: 'abilityState', active: false, permanent: true } }, { audience: { kind: 'seat', seat: 1 } });
  const changed = { ...base, journal: [...journal, loss] };
  expect(ownDayAbilityKinds(changed)).toEqual([]);
  expect(scriptPublicClaimRoles(changed)).toEqual(['Geling']);
});
