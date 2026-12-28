import { validateCharacterContract } from '../plugin/contract.js';
import type { CharacterPlugin, SetupCandidateView, SetupRule } from '../plugin/character-plugin.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { RoleId } from '../domain/role.js';
import type { SetupDistribution, SetupIssueReporter, SetupPlayer } from './game-setup.js';
import { incompatibleWithAllGood, requiresAllGood } from './no-evil-setup.js';

export interface SetupParticipant {
  readonly player: SetupPlayer;
  readonly character: CharacterPlugin;
}

/** Resolve only plugin-declared setup data; role identities stay outside the kernel. */
export function resolveSetupParticipant(owner: SetupParticipant, view: SetupCandidateView, choices: Readonly<Record<string, RoleId>> = {}): SetupParticipant {
  const setup = owner.character.setup;
  if (!setup?.dynamic) return owner;
  const resolved = setup.dynamic(view, choices);
  return { ...owner, character: { ...owner.character, setup: { ...setup, ...resolved,
    extraRoles: [...new Set([...(setup.extraRoles ?? []), ...(resolved.extraRoles ?? [])])] } } };
}

interface SetupRuleContext {
  readonly reservedMinion?: RoleId;
  readonly participants: readonly SetupParticipant[];
  readonly active: readonly SetupParticipant[];
  readonly required: ReadonlySet<RoleId>;
  readonly actual: SetupDistribution;
  readonly base: SetupDistribution | undefined;
  readonly choices: ReadonlyMap<number, number> | undefined;
  readonly registry: CharacterRegistry;
  readonly report: SetupIssueReporter;
  readonly checkAlignments?: boolean;
}

/** A reserved Minion has no seat, identity choices, or active abilities until a Demon exists. */
export function isReservableMinion(role: RoleId, scriptRoles: readonly RoleId[], registry: CharacterRegistry): boolean {
  const character = registry.get(role);
  return scriptRoles.includes(role) && character?.team === 'minion' && !character.setup?.virtual
    && !!character.setup?.rules?.includes('demon-neighbor') && validateCharacterContract(character).ok;
}

interface SetupCompositionContext extends Omit<SetupRuleContext, 'participants' | 'actual' | 'checkAlignments'> {
  readonly participants?: readonly SetupParticipant[];
  readonly actual?: SetupDistribution;
  readonly count: number;
}

/** A virtual setup is selected only by a complete, uniquely matching no-Demon bag. */
export function matchingVirtualSetups(ctx: SetupCompositionContext, scriptRoles: readonly RoleId[]): SetupParticipant[] {
  if (!ctx.actual || ctx.actual.demon > 0 || ctx.active.some(owner =>
    owner.character.setup?.noStartingDemon || requiresAllGood(owner.character))) return [];
  return [...new Set(scriptRoles)].flatMap(role => {
    const character = ctx.registry.get(role);
    if (!character?.setup?.virtual || !character.setup.noStartingDemon || !validateCharacterContract(character).ok) return [];
    const owner: SetupParticipant = {player:{seat:0,role,alignment:'evil'},character};
    let valid = true;
    const targets = setupDistributions({...ctx,active:[...ctx.active,owner],report:()=>{valid=false;}});
    return valid && targets.some(target => Object.entries(ctx.actual!).every(([team,count]) => target[team as keyof SetupDistribution] === count)) ? [owner] : [];
  });
}

/** All non-demon seats remain eligible for replacement until the pre-setup allocation. */
export function deferredSetupDistributions(count: number): SetupDistribution[] {
  return Array.from({length:count}, (_,outsider) => ({townsfolk:count-1-outsider, outsider, minion:0, demon:1}));
}

export function deferredMinionCapacity(roles: Iterable<RoleId>, registry: CharacterRegistry): number {
  return [...new Set(roles)].filter(id => registry.get(id)?.team === 'minion' && validateCharacterContract(registry.get(id)).ok).length;
}

const compositionProfiles = (active: readonly SetupParticipant[]) => active.flatMap((owner) =>
  (['no-evil-characters', 'replace-minions-with-self', 'majority-self'] as const)
    .filter((rule) => hasRule(owner, rule)).map((rule) => ({ owner, rule })),
);

const hasRule = (owner: SetupParticipant, rule: SetupRule): boolean => owner.character.setup?.rules?.includes(rule) ?? false;
const isBasePlayer = ({ character }: SetupParticipant): boolean => character.team !== 'traveler' && character.team !== 'fabled';

/** 只解释插件声明，不依赖官方角色 id，也不执行任何运行时技能。 */
export function evaluateSetupRules(ctx: SetupRuleContext): SetupDistribution[] {
  const deferred = ctx.active.some(owner => owner.character.setup?.deferredMinionSetup);
  if (deferred && ctx.active.some(owner => requiresAllGood(owner.character))) {
    ctx.report('conflicting-setup-rules', 'setup.rules', 'cannot allocate Minions in an all-good setup');
    return [];
  }
  if (deferred) ctx = { ...ctx, active:ctx.active.filter(owner => owner.character.setup?.deferredMinionSetup) };
  const profiles = compositionProfiles(ctx.active);
  const profile = profiles[0];
  const noEvil = profile?.rule === 'no-evil-characters';
  const evilTownsfolk = !noEvil && ctx.active.some((owner) => hasRule(owner, 'one-evil-townsfolk'));
  const repeatedRoles = new Set(ctx.active.filter((owner) =>
    hasRule(owner, 'replace-minions-with-self') || hasRule(owner, 'majority-self'),
  ).map(({ player }) => player.role));
  const seen = new Map<RoleId, number>();
  for (const { player, character } of ctx.participants) {
    const path = `players[seat=${player.seat}]`;
    const count = (seen.get(player.role) ?? 0) + 1;
    if (count > (character.setup?.maxInstances ?? 1) && !repeatedRoles.has(player.role)) ctx.report('duplicate-role', `${path}.role`, 'role exceeds its declared capacity');
    seen.set(player.role, count);
    const expectedAlignment = noEvil ? 'good' : character.team === 'demon' || character.team === 'minion' ? 'evil' : 'good';
    const exempt = !noEvil && (character.team === 'traveler' || (character.team === 'townsfolk' && evilTownsfolk && !hasRule({player,character},'replace-good-with-self')));
    if (ctx.checkAlignments !== false && ((!exempt && player.alignment !== expectedAlignment) || !['good', 'evil'].includes(player.alignment))) {
      ctx.report('invalid-starting-alignment', `${path}.alignment`, 'alignment does not match the starting role and active setup rules');
    }
  }
  if (ctx.checkAlignments !== false && evilTownsfolk && ctx.participants.filter(({ player, character }) => character.team === 'townsfolk' && player.alignment === 'evil').length !== 1) {
    ctx.report('evil-townsfolk-count', 'players', 'setup requires exactly one evil townsfolk');
  }
  if (deferred && ctx.reservedMinion !== undefined) {
    ctx.report('conflicting-setup-rules', 'reservedMinion', 'cannot reserve a Minion during deferred Minion allocation');
    return [];
  }
  if (deferred) return ctx.base ? deferredSetupDistributions(Object.values(ctx.actual).reduce((sum,n) => sum+n,0)) : [];
  checkNeighbors(ctx);
  checkTopology(ctx);

  return setupDistributions({ ...ctx, count: Object.values(ctx.actual).reduce((sum, value) => sum + value, 0) });
}

function checkTopology(ctx: SetupRuleContext): void {
  const seats = ctx.participants;
  const eligible = seats.map(({ character, player }) => character.team === 'minion' || character.team === 'demon' || player.alignment === 'evil');
  for (const owner of ctx.active) {
    if (owner.character.setup?.seatTopology !== 'evil-contiguous-demon-interior') continue;
    const index = seats.findIndex(p => p.player.seat === owner.player.seat);
    const size = seats.length;
    const inLine = new Set<number>([index]);
    for (const step of [-1, 1]) for (let distance = 1; distance < size; distance++) {
      const next = (index + step * distance + size) % size;
      if (!eligible[next]) break;
      inLine.add(next);
    }
    const interior = eligible[(index + size - 1) % size] && eligible[(index + 1) % size];
    const allIncluded = seats.every(({ character }, i) => character.team !== 'minion' && character.team !== 'demon' || inLine.has(i));
    if (!interior || !allIncluded) ctx.report('seat-topology', `players[seat=${owner.player.seat}]`, 'mandatory evil characters must form one cyclic line with the declaring demon inside it');
  }
}

/** 配比查询与两种校验入口共享的唯一数学内核；缺少完整指派时不猜军团配比。 */
export function setupDistributions(ctx: SetupCompositionContext): SetupDistribution[] {
  const profiles = compositionProfiles(ctx.active);
  if (ctx.reservedMinion !== undefined) {
    if (profiles.length || !ctx.active.some(({ character }) => character.setup?.noStartingDemon && character.setup.deferDemonNeighbor)) {
      ctx.report('conflicting-setup-rules', 'reservedMinion', 'a reserved Minion requires a setup that defers Demon neighbors');
      return [];
    }
    if (ctx.active.some(owner => hasRule(owner, 'replace-good-with-self'))) {
      ctx.report('setup-interaction-conflict', 'reservedMinion', 'a reserved Minion cannot replace a collective good character');
      return [];
    }
  }
  if (profiles.length > 1) ctx.report('conflicting-setup-rules', 'setup.rules', 'multiple whole-composition rules are active');
  const profile = profiles[0];
  const noEvil = profile?.rule === 'no-evil-characters';
  if (noEvil && ctx.active.some(owner => incompatibleWithAllGood(owner.character))) {
    ctx.report('conflicting-setup-rules', 'setup.rules', 'all-good setup requires only unreplaced good characters');
    return [];
  }

  let outsiderDeltas = [0];
  let minionDelta = ctx.reservedMinion === undefined ? 0 : -1;
  let anyOutsiders = false;
  let hasCountAdjustment = false;
  const choiceSeats = new Set<number>();
  for (const owner of ctx.active) {
    const setup = owner.character.setup;
    hasCountAdjustment ||= setup?.outsiderDelta !== undefined || setup?.minionDelta !== undefined;
    const delta = setup?.outsiderDelta;
    minionDelta += setup?.minionDelta ?? 0;
    if (typeof delta === 'number') outsiderDeltas = outsiderDeltas.map((total) => total + delta);
    else if (delta === 'any') anyOutsiders = true;
    else if (delta !== undefined) {
      choiceSeats.add(owner.player.seat);
      const chosen = ctx.choices?.get(owner.player.seat);
      if (chosen === undefined) ctx.report('setup-choice-required', `outsiderChoices[${owner.player.seat}]`, 'an explicit outsider adjustment choice is required');
      else if (!delta.includes(chosen)) ctx.report('invalid-setup-choice', `outsiderChoices[${owner.player.seat}]`, 'choice is outside the declared alternatives');
      const alternatives = chosen !== undefined && delta.includes(chosen) ? [chosen] : delta;
      outsiderDeltas = [...new Set(outsiderDeltas.flatMap((total) => alternatives.map((value) => total + value)))];
    }
  }
  for (const seat of ctx.choices?.keys() ?? []) {
    if (!choiceSeats.has(seat)) ctx.report('invalid-setup-choice', `outsiderChoices[${seat}]`, 'seat has no active variable outsider modifier');
  }
  if (!ctx.base || profiles.length > 1) return [];

  const count = ctx.count;
  if (profile?.rule === 'majority-self') {
    if (!ctx.actual || !ctx.participants) return [];
    const copies = ctx.participants.filter((participant) => isBasePlayer(participant) && participant.player.role === profile.owner.player.role).length;
    if (copies <= count / 2) ctx.report('majority-role-required', 'players', 'declaring role must occupy more than half the non-traveler seats');
    if (ctx.participants.some(owner => isBasePlayer(owner) && owner.player.role !== profile.owner.player.role && (owner.character.team === 'demon' || owner.character.team === 'minion')))
      ctx.report('replacement-role-required', 'players', 'remaining seats must use good character categories');
    if (hasCountAdjustment) {
      ctx.report('conflicting-setup-rules', 'setup.rules', 'majority composition has no documented base for numeric adjustments');
      return [];
    }
    // Good categories share the remaining slots without a fixed outsider split.
    return [{ ...ctx.actual }];
  }

  const minimum = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  for (const role of ctx.required) {
    const team = ctx.registry.get(role)?.team;
    if (team && team !== 'traveler' && team !== 'fabled') minimum[team]++;
  }
  let minion = ctx.base.minion + minionDelta;
  let demon = ctx.base.demon;
  if (ctx.active.some(owner => owner.character.setup?.noStartingDemon)) demon = 0;
  if (minion < 0) return [];
  if (noEvil) { minion = 0; demon = 0; }
  else if (profile?.rule === 'replace-minions-with-self') {
    demon += minion;
    minion = 0;
    if (ctx.participants?.some(({ player, character }) => character.team === 'demon' && player.role !== profile.owner.player.role)) {
      ctx.report('replacement-role-required', 'players', 'all demon slots must use the declaring replacement role');
    }
  } else {
    minion = Math.max(minion, minimum.minion);
    demon = Math.max(demon, minimum.demon);
  }
  // A completed bag may already contain the replacement tokens for all good seats.
  if (ctx.active.some(owner => hasRule(owner,'replace-good-with-self'))
    && ctx.participants?.every(owner => !isBasePlayer(owner) || owner.player.alignment === 'evil'
      || hasRule(owner,'replace-good-with-self'))) {
    const normal = anyOutsiders ? Array.from({length:count+1},(_,i)=>i) : outsiderDeltas.map(d => Math.max(0,ctx.base!.outsider+d,minimum.outsider));
    if (!normal.includes(0)) outsiderDeltas.push(-ctx.base.outsider);
  }
  const outsiders = anyOutsiders
    ? Array.from({ length: count + 1 }, (_, index) => index)
    : [...new Set(outsiderDeltas.map((delta) => Math.max(0, ctx.base!.outsider + delta, minimum.outsider)))];
  return outsiders.map((outsider) => ({ townsfolk: count - outsider - minion - demon, outsider, minion, demon }))
    .filter((target) => Object.entries(target).every(([team, value]) =>
      Number.isSafeInteger(value) && value >= minimum[team as keyof SetupDistribution],
    ));
}

function checkNeighbors(ctx: SetupRuleContext): void {
  if (ctx.actual.demon === 0 && ctx.active.some(owner => owner.character.setup?.noStartingDemon && owner.character.setup.deferDemonNeighbor)) return;
  for (const owner of ctx.participants) {
    if (!ctx.active.some(({ player }) => player.role === owner.player.role) || !hasRule(owner, 'demon-neighbor')) continue;
    const index = ctx.participants.indexOf(owner);
    const length = ctx.participants.length;
    const neighbors = [ctx.participants[(index + length - 1) % length], ctx.participants[(index + 1) % length]];
    if (!neighbors.some((neighbor) => neighbor !== owner && neighbor?.character.team === 'demon' && isBasePlayer(neighbor))) {
      ctx.report('demon-neighbor-required', `players[seat=${owner.player.seat}]`, 'role must sit immediately next to a true demon');
    }
  }
}
