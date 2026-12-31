import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import type { Alignment } from '../domain/alignment.js';
import { statusOf } from '../domain/status.js';
import { advanceAbilityInstance, frozenEffect } from '../status/effect-runtime.js';
import { applyDeath } from '../death/stages/apply-death.js';
import { recordGameEvent } from '../journal/index.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { PluginState } from '../plugin/plugin-state.js';
import { demonPlayers } from '../rules/demon-presence.js';
import { tableRole, MAX_TRAVELERS } from './catalog.js';
import { travelerRecognition } from './records.js';
import type { JournalEvent } from '../journal/index.js';

export interface TableSetup {
  order: number[];
  travelers: { seat: number; role: string; alignment: Alignment }[];
  fabled: string[];
}
export interface TableUpdate extends TableSetup {
  announcement: string;
  fact?: Extract<JournalEvent, { type: 'ability.announced' }>['fact'];
  polling?: boolean;
  exiled?: number;
}

export const isTraveler = (role: string) => tableRole(role)?.category === 'traveler';
export const countRegularAlive = (players: readonly Player[], registry: CharacterRegistry) =>
  players.filter(p => p.alive && registry.get(p.role)?.team !== 'traveler').length;

export function clockwisePlayers(state: GameState) {
  return state.tableOrder ? [...state.players] : [...state.players].sort((a, b) => a.seat - b.seat);
}
export function afterSeat(state: GameState, seat: number) {
  const all = clockwisePlayers(state);
  const at = all.findIndex(p => p.seat === seat) + 1;
  return [...all.slice(at), ...all.slice(0, at)];
}

export function setupCompositions<T extends { townsfolk: number; outsider: number }>(expected: readonly T[], fabled?: readonly string[]) {
  if (!fabled?.includes('sentinel')) return expected;
  return expected.flatMap(option => [0, -1, 1].flatMap(delta => {
    const outsider = option.outsider + delta;
    const townsfolk = option.townsfolk - delta;
    return outsider >= 0 && townsfolk >= 0 ? [{ ...option, outsider, townsfolk }] : [];
  }));
}

/** The room supplies only seat numbers and identities. Accounts never enter the engine. */
export function initializeTable(state: GameState, table: TableSetup, registry: CharacterRegistry) {
  const seats = new Set(state.players.map(p => p.seat));
  if (table.travelers.length > MAX_TRAVELERS || table.fabled.some(id => tableRole(id)?.category !== 'fabled')
    || new Set(table.fabled).size !== table.fabled.length
    || new Set(table.travelers.map(p => p.role)).size !== table.travelers.length) throw new Error('invalid table roles');
  for (const person of table.travelers) {
    const { seat, role, alignment } = person;
    if (!Number.isInteger(seat) || seat < 1 || seat > 20 || seats.has(seat) || !isTraveler(role)
      || registry.get(role)?.team !== 'traveler' || (alignment !== 'good' && alignment !== 'evil')) throw new Error('invalid traveler');
    seats.add(seat);
    state.players.push(newTraveler(person));
  }
  if (table.order.length !== seats.size || table.order.some(seat => !seats.delete(seat))) throw new Error('invalid clockwise order');
  arrange(state, table);
}

function newTraveler({ seat, role, alignment }: TableSetup['travelers'][number]): Player {
  return { seat, role, alignment, alive: true, votes: tableRole(role)?.startingVotes ?? UNLIMITED_VOTES, status: { effects: [] } };
}
function arrange(state: GameState, table: TableSetup) {
  state.tableOrder = true;
  state.fabled = [...table.fabled];
  state.players.sort((a, b) => table.order.indexOf(a.seat) - table.order.indexOf(b.seat));
}

/** Evil travelers learn the demon only. They do not join minion recognition. */
export function informTraveler(state: GameState, seat: number, registry: CharacterRegistry) {
  const demons = demonPlayers(state, registry).filter(p => p.alive).map(p => ({ seat: p.seat }));
  if (demons.length) recordGameEvent(state, {
    audience: { kind: 'seat', seat },
    event: { type: 'information.received', recipientSeat: seat, channel: 'setup',
      actualMessage: { type: 'teamRecognition', groupRole: travelerRecognition, audience: 'minions', demons, minions: [] } },
  });
}

function forgetSeat(state: GameState, seat: number, leaving = true) {
  const grants = new Set(state.grantedAbilities?.filter(g => g.seat === seat || g.granter?.seat === seat).map(g => g.id));
  if (state.grantedAbilities) state.grantedAbilities = state.grantedAbilities.filter(g => !grants.has(g.id));
  for (const player of state.players) {
    player.status.effects = player.status.effects.map(effect => {
      if (effect.state === 'ended') return effect;
      if (effect.source.seat === seat || grants.has(effect.source.instanceId) || (effect.abilityScope && grants.has(effect.abilityScope)))
        return frozenEffect({ ...effect, state: 'ended' });
      const suspensions = effect.suspensions.filter(s => !s.by.startsWith('ability:' + seat + ':') && !grants.has(s.by));
      return suspensions.length === effect.suspensions.length ? effect
        : frozenEffect({ ...effect, suspensions, state: suspensions.length ? 'suspended' : 'active' });
    });
  }
  if (state.retainedAbilities) state.retainedAbilities = state.retainedAbilities.filter(g => g.source !== seat && g.target !== seat);
  if (state.silencedAbilities) state.silencedAbilities = state.silencedAbilities.filter(g => g.sourceSeat !== seat && g.targetSeat !== seat);
  if (!leaving) return;
  if (state.nominationUsage) delete state.nominationUsage[seat];
  if (state.nightWakeSuppressions) delete state.nightWakeSuppressions[seat];
  if (state.dayState.publicVoteBalances) delete state.dayState.publicVoteBalances[seat];
}

/** Called only between commands. Existing players retain their life, votes and plugin state on a move. */
export function updateTable(state: GameState, update: TableUpdate, registry: CharacterRegistry, memory: Map<number, PluginState>) {
  const removed = state.players.filter(p => !update.order.includes(p.seat));
  for (const old of removed) {
    state.players.splice(state.players.indexOf(old), 1);
    forgetSeat(state, old.seat);
    memory.delete(old.seat);
  }
  for (const person of update.travelers) {
    const { seat, role, alignment } = person;
    const player = state.players.find(p => p.seat === seat);
    if (player?.role === role) continue;
    if (player) {
      const before = player.role;
      player.role = role;
      advanceAbilityInstance(player);
      if (player.alive && (tableRole(before)?.startingVotes !== undefined || tableRole(role)?.startingVotes !== undefined))
        player.votes = tableRole(role)?.startingVotes ?? UNLIMITED_VOTES;
      forgetSeat(state, seat, false);
      recordGameEvent(state, { audience: { kind: 'truth' }, event: { type: 'identity.changed', seat, before, after: role } });
    } else {
      (state.seatEntrySeq ??= {})[seat] = state.journal.entries.length + 1;
      const entrant = newTraveler(person);
      // Reusing a number must not revive a previous visitor's ability instance.
      entrant.status.ability = { role, incarnation: state.journal.entries.length + 1 };
      state.players.push(entrant);
    }
    memory.set(seat, {});
    recordGameEvent(state, { audience: { kind: 'seat', seat },
      event: { type: 'information.received', recipientSeat: seat, displayRole: role, channel: 'setup',
        actualMessage: { type: 'identity', role, alignment } } });
    if (!player && alignment === 'evil') informTraveler(state, seat, registry);
  }
  arrange(state, update);
  if (update.announcement) recordGameEvent(state, { audience: { kind: 'public' },
    event: { type: 'ability.announced', text: update.announcement, ...(update.fact && { fact: update.fact }) } });
  const target = state.players.find(p => p.seat === update.exiled);
  if (target && applyDeath(target)) {
    forgetSeat(state, target.seat, false);
    recordGameEvent(state, { audience: { kind: 'truth' }, event: { type: 'life.changed', seat: target.seat, alive: false } });
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: target.seat, alive: false } });
  }
}

export const allowsTableNomination = (state: GameState) => !!activeTableRole(state, 'bishop');
export function activeTableRole(state: GameState, role: string) {
  return state.players.find(p => p.role === role && p.alive && !statusOf(p).drunk && !statusOf(p).poisoned);
}
