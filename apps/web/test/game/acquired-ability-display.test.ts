import { expect, it } from 'vitest';
import { projectSnapshot } from '../../src/features/game/adapter/projectSnapshot';
import { projectStorytellerQueue } from '../../src/features/game/adapter/projectStorytellerQueue';
import { resolveAbilityOwnership } from '../../src/features/game/actions/abilityOwnership';
import { roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import { networkSnapshot, room, playerSnapshot, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import type { JournalEntry } from '@ticktale/core';

const uiRole = (id: string | undefined) => id ? id[0]!.toUpperCase() + id.slice(1) : '';
const info = (seq: number, message: Extract<JournalEntry['event'], { type: 'information.received' }>['actualMessage'], displayRole: string) =>
  journalEntry(seq, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole, actualMessage: message });
function project(role: string, entries: JournalEntry[]) {
  const latest = networkSnapshot();
  latest.game = { id: 'ability-display', lifecycle: 'running', busy: false, phase: 'night', dayNumber: 1,
    players: Array.from({ length: 7 }, (_, i) => ({ seat: i + 1, alive: true })), self: { seat: 1, role, alignment: 'good', dayAbilities: [] },
    actions: [], actionCards: [], decisions: [], journalHead: entries.length, journalEpoch: 'audit', voting: null,
    nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
  return projectSnapshot({ latest, room, local: undefined, isStoryteller: false, selfSeat: 1, uiRole,
    drafts: { notices: {}, noticeVersions: {}, information: {}, bluffs: {} }, submitted: new Set(), accepted: new Set(),
    journal: { entries, epoch: 'audit' }, connectionState: 'connected', busy: false, error: undefined, now: () => 1000 });
}

it('shows the Philosopher chosen night ability and clears it on revival', () => {
  const entries = [journalEntry(1, { type: 'choice.made', chooserSeat: 1, displayRole: 'philosopher', choiceKind: 'role', selection: { role: 'monk' } })];
  expect(project('philosopher', entries).myRole?.abilityRoleIds).toEqual(['Monk']);
  entries.push(journalEntry(2, { type: 'life.announced', seat: 1, alive: true }));
  expect(project('philosopher', entries).myRole?.abilityRoleIds).toBeUndefined();
});

it('does not confuse a Widow alert with the Alchemist formula', () => {
  expect(project('alchemist', [info(1, { type: 'roleInPlay', role: 'poisoner' }, 'alchemist'),
    info(2, { type: 'roleInPlay', role: 'widow' }, 'widow')]).myRole?.abilityRoleIds).toEqual(['Poisoner']);
});

it('clears the inherited Butler badge only after the next fatal execution', () => {
  const grant = { type: 'abilityGrant', role: 'butler', direction: 'received' } as const;
  const history = [info(1, grant, 'butler'), journalEntry(2, { type: 'execution.resolved', seat: 3, died: false })];
  expect(project('cannibal', history).myRole?.abilityRoleIds).toEqual(['Butler']);
  history.push(journalEntry(3, { type: 'execution.resolved', seat: 2, died: true }));
  expect(project('cannibal', history).myRole?.abilityRoleIds).toBeUndefined();
  expect(project('imp', history).myRole?.abilityRoleIds).toEqual(['Butler']);
  history.push(info(4, grant, 'butler'));
  expect(project('cannibal', history).myRole?.abilityRoleIds).toEqual(['Butler']);
});

it('clears old Boffin gifts after an identity change', () => {
  const entries = [info(1, { type: 'abilityGrant', role: 'empath', direction: 'received' }, 'boffin'),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'monk', alignment: 'good' } })];
  expect(project('monk', entries).myRole?.abilityRoleIds).toBeUndefined();
});

it('keeps historical native actions attached to the role at that time', () => {
  const action = { ...targetAction('Monk'), ownerRoleId: 'Monk', actorId: '1', round: 1 };
  expect(resolveAbilityOwnership(action, playerSnapshot({ myRole: { roleId: 'Philosopher', faction: 'good' }, round: 3 })))
    .toEqual({ headerRoleId: 'Monk' });
});

it('uses the historical identity for journal-backed cards without owner metadata', () => {
  const identity = (seq: number, role: string) => journalEntry(seq, { type: 'information.received', recipientSeat: 1,
    channel: 'setup', actualMessage: { type: 'identity', role, alignment: 'good' } });
  const receipt = info(2, { type: 'evilNeighborCount', count: 0 }, 'empath');
  const action = { ...targetAction('Empath'), actorId: '1', eventId: receipt.id, round: 1 };
  expect(resolveAbilityOwnership(action, playerSnapshot({ myRole: { roleId: 'Philosopher', faction: 'good' },
    journal: [identity(1, 'empath'), receipt, identity(3, 'philosopher')] }))).toEqual({ headerRoleId: 'Empath' });
});

it.each(['barber', 'moonchild', 'choirboy', 'godfather', 'xaan'])('omits an untriggered %s slot after it finishes', roleId => {
  const summary = { id: 'slot', night: 2, actorSeat: 1, roleId, state: 'completed' as const, targets: [], roleTargets: [] };
  expect(projectStorytellerQueue({ actions: [summary] }, [], 2, uiRole)).toEqual([]);
  const queued = projectStorytellerQueue({ actions: [{ ...summary, state: 'running' }] }, [], 2, uiRole)[0]!;
  expect(roleReadOnlyPrompt(queued, 'storyteller')).toBe('本项行动进行中。');
});
