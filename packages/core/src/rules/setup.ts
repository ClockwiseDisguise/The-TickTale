import type { Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { setupRequirements, type CharacterPlugin, type SetupCandidateView } from '../plugin/character-plugin.js';
import { validateCharacterContract } from '../plugin/contract.js';
import { validateSetupKernel } from './game-setup.js';
import type { GameSetupIssue, GameSetupIssueCode, SetupChoices } from './game-setup.js';
import { deferredMinionCapacity, deferredSetupDistributions, isReservableMinion, matchingVirtualSetups, resolveSetupParticipant, setupDistributions } from './setup-character-rules.js';
import type { SetupParticipant } from './setup-character-rules.js';
import { incompatibleWithAllGood, requiresAllGood } from './no-evil-setup.js';
import { baseSetupComposition, SETUP_TEAMS } from './setup-composition.js';
import type { SetupComposition, SetupTeam } from './setup-composition.js';
import { setupCompositions } from '../table/participants.js';

export { baseSetupComposition, SETUP_TEAMS } from './setup-composition.js';
export type { SetupComposition, SetupTeam } from './setup-composition.js';
export { assertGameSetup, GameSetupError, validateGameSetup } from './game-setup.js';
export type {
  GameSetupInput, GameSetupIssue, GameSetupIssueCode, GameSetupValidation, SetupChoices, SetupDistribution, SetupPlayer,
} from './game-setup.js';

export interface SetupScript {
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

/** 结构入口不要求真实 alignment；严格最终指派使用 validateGameSetup。 */
export interface SetupSeat {
  readonly seat: number;
  readonly role: RoleId;
}

/** An explicit numeric choice belonging to the setup modifier on this seat. */
export interface SetupSeatWithOutsiderAdjustment extends SetupSeat {
  readonly outsiderAdjustment?: number;
  readonly choices?: Readonly<Record<string, RoleId>>;
}

export function outsiderAdjustmentAlternatives(role: RoleId, registry: CharacterRegistry,
  view?: SetupCandidateView, choices: Readonly<Record<string, RoleId>> = {}): readonly number[] | undefined {
  const setup = registry.get(role)?.setup;
  const delta = (view ? setup?.dynamic?.(view, choices).outsiderDelta : undefined) ?? setup?.outsiderDelta;
  return Array.isArray(delta) ? delta : undefined;
}

export function outsiderChoicesFromPresets(presets: readonly SetupSeatWithOutsiderAdjustment[]): ReadonlyMap<number, number> {
  const choices = new Map<number, number>();
  for (const { seat, outsiderAdjustment } of presets) {
    if (outsiderAdjustment !== undefined) choices.set(seat, outsiderAdjustment);
  }
  return choices;
}

export interface SetupRequest {
  readonly fabled?: readonly string[];
  readonly script: SetupScript;
  readonly seats: readonly SetupSeat[];
  readonly reservedMinion?: RoleId;
  readonly outsiderChoices?: ReadonlyMap<number, number>;
  /** 角色准备期选择（酒鬼伪装等）；省略时跳过校验。 */
  readonly setupChoices?: SetupChoices;
}

export interface SetupDeps {
  readonly registry: CharacterRegistry;
}

export type SetupIssueCode = GameSetupIssueCode | 'invalid-script' | 'player-count-out-of-range'
  | 'unsupported-player-count' | 'unsupported-role-team' | 'invalid-composition' | 'team-count-mismatch';

export interface SetupIssue extends Omit<GameSetupIssue, 'code' | 'path'> {
  readonly code: SetupIssueCode;
  readonly path?: string;
  readonly seat?: number;
  readonly team?: Team;
  readonly expected?: number;
  readonly actual?: number;
}

export interface SetupValidation {
  readonly virtualRoles?: readonly RoleId[];
  readonly ok: boolean;
  readonly issues: readonly SetupIssue[];
  /** 保留旧的单配比字段；无法唯一决定或无法计算时为 null。 */
  readonly expected: SetupComposition | null;
  /** 完整候选；有 issues 时不得开局。 */
  readonly expectedOptions: readonly SetupComposition[];
  readonly actual: SetupComposition;
}

export class SetupError extends Error {
  readonly issues: readonly SetupIssue[];
  constructor(issues: readonly SetupIssue[]) {
    super('invalid setup: ' + issues.map((issue) => issue.message).join('; '));
    this.name = 'SetupError';
    this.issues = [...issues];
  }
}

/**
 * 保留已发布的配比查询，与校验共享数学内核。未选教父参数、任意外来者、
 * 军团等无法仅凭人数与角色集合唯一决定配比时返回 null，不猜默认答案。
 */
export function expectedSetupComposition(
  playerCount: number, inPlayRoles: Iterable<RoleId>, registry: CharacterRegistry,
): SetupComposition | null {
  return expectedSetupCompositionForSeats(playerCount,
    [...new Set(inPlayRoles)].map((role, index) => ({ seat: index + 1, role })), registry);
}

/** Only a preview may infer a missing source. A submitted bag must actually contain or match it. */
function reservationSource(count: number, presets: readonly SetupSeatWithOutsiderAdjustment[], registry: CharacterRegistry,
  scriptRoles: readonly RoleId[], reserved: RoleId): CharacterPlugin | undefined {
  const base = baseSetupComposition(count);
  if (!base || !isReservableMinion(reserved, scriptRoles, registry)) return;
  let freeMinions = base.minion - 1;
  let source: CharacterPlugin | undefined;
  const view = { scriptRoles, seats: presets, registry };
  const seen = new Set<RoleId>();
  for (const { role, seat, choices } of presets) {
    const character = registry.get(role);
    if (!character || requiresAllGood(character) || role === reserved || character.team === 'demon' || character.setup?.rules?.includes('replace-good-with-self')) return;
    if (character.team === 'minion') freeMinions--;
    if (seen.has(role)) continue;
    seen.add(role);
    let resolved: CharacterPlugin;
    try { resolved = resolveSetupParticipant({ player: { role, seat, alignment: 'good' }, character }, view, choices).character; }
    catch { return; }
    freeMinions += resolved.setup?.minionDelta ?? 0;
    if (resolved.setup?.noStartingDemon && resolved.setup.deferDemonNeighbor) source = resolved;
  }
  if (source) return freeMinions >= 0 ? source : undefined;
  const sources = scriptRoles.map(id => registry.get(id)).filter((role): role is CharacterPlugin =>
    !!role?.setup?.noStartingDemon && !!role.setup.deferDemonNeighbor && role.id !== reserved);
  // A virtual Demon adds its own Minion slot. A seated Summoner needs a slot of its own.
  return sources.find(role => role.setup?.virtual && freeMinions + (role.setup.minionDelta ?? 0) >= 0)
    ?? sources.find(role => role.team === 'minion' && freeMinions + (role.setup?.minionDelta ?? 0) >= 1);
}

export function canReserveMinion(script: SetupScript, count: number, presets: readonly SetupSeatWithOutsiderAdjustment[],
  registry: CharacterRegistry, role: RoleId): boolean {
  return count >= script.minPlayers && count <= script.maxPlayers
    && !!reservationSource(count, presets, registry, script.roles, role);
}

/** Uses numbered presets, including any explicit outsider adjustment already chosen. */
export function expectedSetupCompositionForSeats(
  playerCount: number, presets: readonly SetupSeatWithOutsiderAdjustment[], registry: CharacterRegistry, scriptRoles?: readonly RoleId[],
  reservedMinion?: RoleId, fabled?: readonly string[],
): SetupComposition | null {
  if (reservedMinion !== undefined) {
    const source = reservationSource(playerCount, presets, registry, scriptRoles ?? [], reservedMinion);
    if (!source) return null;
    if (!presets.some(p => p.role === source.id)) presets = [...presets, { seat: 0, role: source.id }];
  }
  const options = setupOptionsForSeats(playerCount, presets, registry, scriptRoles, reservedMinion);
  if (options.length !== 1) return null;
  const targets = setupCompositions(options, fabled);
  if (targets.length === 1) return targets[0]!;
  // 多个合法目标中，优先保留普通配比；已选人数超出时跟随实际配角。
  const count = (team: SetupTeam) => presets.filter(p => registry.get(p.role)?.team === team).length;
  const townsfolk = count('townsfolk'), outsider = count('outsider');
  const overflow = (target: SetupComposition) =>
    Math.max(0, townsfolk - target.townsfolk) + Math.max(0, outsider - target.outsider);
  return targets.reduce((best, target) => overflow(target) < overflow(best) ? target : best, options[0]!);
}

function setupOptionsForSeats(
  playerCount: number, presets: readonly SetupSeatWithOutsiderAdjustment[], registry: CharacterRegistry, scriptRoles?: readonly RoleId[],
  reservedMinion?: RoleId,
): readonly SetupComposition[] {
  const base = baseSetupComposition(playerCount);
  if (!base) return [];
  if (presets.some(p => registry.get(p.role)?.setup?.deferredMinionSetup)) return [];
  const active: SetupParticipant[] = [];
  const required = new Set<RoleId>();
  const seen = new Set<RoleId>();
  for (const { seat, role, choices } of presets) {
    if (seen.has(role)) continue;
    seen.add(role);
    const character = registry.get(role);
    if (!character || !validateCharacterContract(character).ok) return [];
    const alignment = character.team === 'minion' || character.team === 'demon' ? 'evil' : 'good';
    let owner: SetupParticipant;
    try { owner = resolveSetupParticipant({ player: { seat, role, alignment }, character }, { seats: presets, scriptRoles: scriptRoles ?? registry.all().map(p => p.id), registry }, choices); }
    catch { return []; }
    active.push(owner);
    for (const extra of owner.character.setup?.extraRoles ?? []) {
      const target = registry.get(extra);
      if (!target || !validateCharacterContract(target).ok) return [];
      required.add(extra);
    }
  }
  const issues: GameSetupIssue[] = [];
  if (scriptRoles && presets.length === playerCount) {
    const actual = {townsfolk:0,outsider:0,minion:0,demon:0};
    for (const preset of presets) {
      const team = registry.get(preset.role)?.team;
      if (team && team in actual) actual[team as keyof SetupComposition]++;
    }
    const virtual = matchingVirtualSetups({
      count: playerCount, actual, active, participants: active, required, base,
      choices: outsiderChoicesFromPresets(presets), registry, report: () => {}, reservedMinion,
    }, scriptRoles);
    if (virtual.length > 1) return [];
    active.push(...virtual);
  }
  const options = setupDistributions({
    count: playerCount, active, required, base, choices: outsiderChoicesFromPresets(presets), registry,
    participants: active, reservedMinion,
    report: (code, path, message) => { issues.push({ code, path, message }); },
  });
  return issues.length === 0 ? options : [];
}

/**
 * 兼容 StartGameRequest 的一次性结构/配比入口：保留剧本人数范围、未选的
 * 未实现候选及不检查 alignment 的边界。旅行者和传奇独立于普通配角。
 * 配比、依赖、插件契约与座位规则复用同一内核。
 */
export function validateSetup(request: SetupRequest, { registry }: SetupDeps): SetupValidation {
  const issues: SetupIssue[] = [];
  if (request.script.roles.length === 0) issues.push({ code: 'invalid-script', message: 'script must list at least one role' });
  for (const role of request.script.roles) {
    if (typeof role !== 'string' || role.length === 0 || role !== role.trim()) {
      issues.push({ code: 'invalid-script', message: 'script roles must be non-empty trimmed role ids' });
    }
  }
  const { minPlayers, maxPlayers } = request.script;
  const validRange = Number.isSafeInteger(minPlayers) && Number.isSafeInteger(maxPlayers) && minPlayers >= 1 && minPlayers <= maxPlayers;
  if (!validRange) issues.push({ code: 'invalid-script', message: 'script player range must contain positive integers with minPlayers <= maxPlayers' });
  const withinRange = validRange && request.seats.length >= minPlayers && request.seats.length <= maxPlayers;
  if (validRange && !withinRange) issues.push({ code: 'player-count-out-of-range', message: 'player count is outside the script range' });

  const result = validateSetupKernel({
    fabled: request.fabled,
    players: request.seats.map(({ seat, role }) => ({
      seat, role,
      alignment: registry.get(role)?.team === 'minion' || registry.get(role)?.team === 'demon' ? 'evil' : 'good',
    })),
    scriptRoles: request.script.roles,
    reservedMinion: request.reservedMinion,
    outsiderChoices: request.outsiderChoices,
    setupChoices: request.setupChoices,
  }, registry, { checkAlignments: false, allowUnregisteredScriptRoles: true, allowTravelers: false });

  for (const current of result.issues) {
    if (current.code === 'invalid-player-count') {
      if (withinRange && !baseSetupComposition(request.seats.length)) {
        issues.push({ code: 'unsupported-player-count', message: 'no base composition is defined for this player count' });
      }
      continue;
    }
    if (current.code === 'composition-mismatch') {
      const target = result.expected.length === 1 ? result.expected[0] : undefined;
      if (target) {
        for (const team of SETUP_TEAMS) {
          if (target[team] !== result.actual[team]) issues.push({
            code: 'team-count-mismatch', message: team + ' count does not match the expected composition',
            team, expected: target[team], actual: result.actual[team],
          });
        }
      } else issues.push({ ...current, code: 'team-count-mismatch' });
      continue;
    }
    const code: SetupIssueCode = current.code === 'duplicate-script-role' ? 'invalid-script'
      : current.code === 'unseatable-role' ? 'unsupported-role-team'
      : current.code === 'impossible-composition' ? 'invalid-composition'
      : current.code === 'unknown-extra-role' ? 'unknown-role' : current.code;
    const index = /^players\[(\d+)\]/.exec(current.path);
    const seatMatch = /^(?:players\[seat=|setup\[|outsiderChoices\[)(\d+)\]/.exec(current.path);
    const entry = index ? request.seats[Number(index[1])]
      : seatMatch ? request.seats.find((seat) => seat.seat === Number(seatMatch[1])) : undefined;
    issues.push({
      ...current, code,
      ...(entry ? { seat: entry.seat, role: current.role ?? entry.role, team: registry.get(current.role ?? entry.role)?.team } : {}),
    });
  }
  return {
    ok: issues.length === 0, issues, actual: result.actual,
    ...(result.virtualRoles ? {virtualRoles:result.virtualRoles} : {}),
    expected: result.expected.length === 1 ? result.expected[0]! : null,
    expectedOptions: result.expected,
  };
}

export function assertValidSetup(request: SetupRequest, deps: SetupDeps): SetupValidation {
  const validation = validateSetup(request, deps);
  if (!validation.ok) throw new SetupError(validation.issues);
  return validation;
}

export interface SetupPoolPlan {
  readonly fixed: readonly SetupSeatWithOutsiderAdjustment[];
  readonly pools: readonly { readonly roles: readonly RoleId[]; readonly count: number }[];
}

interface PoolPlanSearch {
  readonly plans: readonly SetupPoolPlan[];
  readonly shortages: readonly { readonly team: SetupTeam; readonly available: number; readonly required: number }[];
  readonly tooManyModifiers: boolean;
  readonly unresolvable: boolean;
  readonly negativeSlots: boolean;
}

/** The distribution depends on the sum of numeric choices, so keep one assignment
 * per reachable total instead of expanding the full Cartesian product. */
function modifierPresets(roles: readonly RoleId[], scriptRoles: readonly RoleId[], registry: CharacterRegistry): SetupSeatWithOutsiderAdjustment[][] {
  let variants: SetupSeatWithOutsiderAdjustment[][] = [[]];
  const view = { scriptRoles, seats: roles.map((role, index) => ({ role, seat: index + 1 })), registry };
  for (const [index, role] of roles.entries()) {
    const character = registry.get(role)!;
    let choices: Readonly<Record<string, RoleId>>[] = [{}];
    if (character.setup?.dynamic) for (const requirement of setupRequirements(role, view)) {
      const candidates = requirement.candidates(view);
      const selected = choices.flatMap(prior => candidates.map(value => ({ ...prior, [requirement.id]: value })));
      choices = requirement.optional ? [...choices, ...selected] : selected;
      if (choices.length > 4096) return [];
    }
    const next = new Map<string, SetupSeatWithOutsiderAdjustment[]>();
    for (const presets of variants) for (const selected of choices) {
      const owner = resolveSetupParticipant({ player: { seat: index + 1, role, alignment: 'good' }, character }, view, selected);
      const delta = owner.character.setup?.outsiderDelta;
      for (const value of Array.isArray(delta) ? delta : [undefined]) {
        const result = [...presets, { seat: index + 1, role, ...(value === undefined ? {} : { outsiderAdjustment: value }),
          ...(Object.keys(selected).length ? { choices: selected } : {}) }];
        const key = `${result.reduce((total, p) => total + (p.outsiderAdjustment ?? 0), 0)}:${JSON.stringify(result.map(p => p.choices ?? {}))}`;
        if (!next.has(key)) next.set(key, result);
      }
    }
    variants = [...next.values()];
    if (variants.length > 4096) return [];
  }
  return variants;
}

function includeRequiredSetupRoles(presets: readonly SetupSeatWithOutsiderAdjustment[], scriptRoles: readonly RoleId[], registry: CharacterRegistry): SetupSeatWithOutsiderAdjustment[] {
  const fixed = [...presets];
  const included = new Set(fixed.map(p => p.role));
  for (let index = 0; index < fixed.length; index++) {
    const preset = fixed[index]!;
    const character = registry.get(preset.role);
    if (!character) continue;
    const owner = resolveSetupParticipant({ player: { ...preset, alignment: 'good' }, character }, { scriptRoles, seats: fixed, registry }, preset.choices);
    for (const role of owner.character.setup?.extraRoles ?? []) if (!included.has(role)) {
      included.add(role); fixed.push({ role, seat: fixed.length + 1 });
    }
  }
  return fixed;
}

/** Resolve setup modifiers before drawing the ordinary roles. Search alternatives,
 * so an impossible Baron draw never poisons all subsequent retries. Failures also
 * record why no plan survived, which the editor surfaces as a readable reason. */
function searchPoolPlans(script: SetupScript, count: number, registry: CharacterRegistry,
  reservedMinion?: RoleId, fabled?: readonly string[]): PoolPlanSearch {
  const none: PoolPlanSearch = {
    plans: [], shortages: [], tooManyModifiers: false, unresolvable: false, negativeSlots: false,
  };
  if (count < script.minPlayers || count > script.maxPlayers) return none;
  if (reservedMinion !== undefined && !isReservableMinion(reservedMinion, script.roles, registry)) return none;
  const roles = [...new Set(script.roles)].filter(id => {
    const character = registry.get(id);
    if (!character) return false;
    if (reservedMinion === undefined) return true;
    return id !== reservedMinion && (character.team !== 'demon' || character.setup?.virtual)
      && !character.setup?.rules?.includes('replace-good-with-self');
  });
  const modifiers = roles.filter((id) => {
    const setup = registry.get(id)?.setup;
    return setup && (setup.noStartingDemon || setup.virtual || setup.deferredMinionSetup || setup.outsiderDelta !== undefined || setup.minionDelta !== undefined || setup.extraRoles?.length || setup.rules?.length || setup.dynamic);
  });
  const collectiveRoles = modifiers.filter(id => registry.get(id)?.setup?.rules?.includes('replace-good-with-self'));
  const base = baseSetupComposition(count);
  const deferredPlans: SetupPoolPlan[] = [];
  for (const role of roles.filter(id=>registry.get(id)?.setup?.rules?.includes('majority-self'))) {
    const good = roles.filter(id=>!modifiers.includes(id) && (registry.get(id)?.team==='townsfolk' || registry.get(id)?.team==='outsider'));
    for (let copies=Math.floor(count/2)+1; copies<=count; copies++) {
      if (good.length < count-copies) continue;
      deferredPlans.push({fixed:Array.from({length:copies},(_,index)=>({seat:index+1,role})),pools:[{roles:good,count:count-copies}]});
    }
  }
  if (base && deferredMinionCapacity(roles, registry) >= base.minion) {
    for (const role of roles.filter(id => registry.get(id)?.setup?.deferredMinionSetup)) {
      for (const target of setupCompositions(deferredSetupDistributions(count), fabled)) {
        const pools = (['townsfolk','outsider'] as const).map(team => ({
          roles: roles.filter(id => registry.get(id)?.team === team && !requiresAllGood(registry.get(id)) && !collectiveRoles.includes(id)).flatMap(id =>
            Array.from({length:registry.get(id)?.setup?.maxInstances ?? 1}, () => id)),
          count:target[team],
        }));
        if (pools.every(pool => pool.roles.length >= pool.count)) deferredPlans.push({fixed:[{seat:1,role}],pools});
      }
    }
  }
  // 超出枚举上限时仍可用普通邪恶角色搭配整体替换，不展开其他设置的组合。
  const tooManyModifiers = modifiers.length > 10;
  const selectionCount = tooManyModifiers ? collectiveRoles.length : 2 ** modifiers.length;
  const ordinary = roles.filter((id) => !modifiers.includes(id)).flatMap(id => Array.from({ length: registry.get(id)?.setup?.maxInstances ?? 1 }, () => id));
  const plans: SetupPoolPlan[] = [...deferredPlans];
  const required = new Map<SetupTeam, number>();
  let unresolvable = false;
  let negativeSlots = false;
  for (let mask = 0; mask < selectionCount; mask++) {
    const selected = tooManyModifiers ? [collectiveRoles[mask]!]
      : modifiers.filter((_, index) => (mask & (1 << index)) !== 0);
    if (selected.some(id => registry.get(id)?.setup?.deferredMinionSetup)) continue;
    const collective = selected.find(id => collectiveRoles.includes(id));
    // 被替换的善良角色不参与配比，也不应留下开局选择。
    if (collective && selected.some(id => id !== collective && ['townsfolk', 'outsider'].includes(registry.get(id)!.team))) continue;
    for (const variant of modifierPresets(selected, script.roles, registry)) {
      const fixed = includeRequiredSetupRoles(variant, script.roles, registry);
      if (hasPrematureNeighbor(fixed, script.roles, registry)) continue;
      // A seated no-Demon source suppresses virtual matching in the final validator.
      if (fixed.some(p => registry.get(p.role)?.setup?.virtual)
        && fixed.some(p => !registry.get(p.role)?.setup?.virtual && registry.get(p.role)?.setup?.noStartingDemon)) continue;
      const options = setupCompositions(setupOptionsForSeats(count, fixed, registry, undefined, reservedMinion), fabled);
      if (!options.length) {
        unresolvable = true;
        continue;
      }
      const seated = fixed.filter(preset => !registry.get(preset.role)?.setup?.virtual);
      if (collective) {
        const target = options.find(option => option.outsider === 0);
        if (!target || target.townsfolk < 1 || target.townsfolk > (registry.get(collective)?.setup?.maxInstances ?? 1)) continue;
        const seats = seated.map((preset, index) => ({ ...preset, seat: index + 1 }));
        for (let i = 1; i < target.townsfolk; i++) seats.push({ seat: seats.length + 1, role: collective });
        const constraints = registry.interactions?.all().filter(rule => rule.hooks.setupAllowed) ?? [];
        const allowed = (candidates: readonly SetupSeat[]) => constraints.every(rule =>
          rule.hooks.setupAllowed?.({ registry, scriptRoles: script.roles, seats: candidates }) !== false);
        if (!allowed(seats)) continue;
        const pools = (['minion', 'demon'] as const).map(team => ({
          count: target[team] - seats.filter(p => registry.get(p.role)?.team === team).length,
          roles: ordinary.filter(id => registry.get(id)?.team === team && allowed([...seats, { seat: seats.length + 1, role: id }])),
        }));
        if (pools.every(pool => pool.count >= 0 && pool.roles.length >= pool.count)) plans.push({ fixed: seats, pools });
        continue;
      }
      const available = SETUP_TEAMS.map(team => ({
        team, roles: ordinary.filter(id => registry.get(id)?.team === team && !fixed.some(p => p.role === id)),
        occupied: seated.filter(preset => registry.get(preset.role)?.team === team).length,
      }));
      for (const target of options) {
        const pools = available.map(({ team, roles, occupied }) => ({ roles, count: target[team] - occupied }));
        if (pools.some(pool => pool.count < 0)) {
          negativeSlots = true;
          continue;
        }
        pools.forEach((pool, index) => {
          const team = SETUP_TEAMS[index]!;
          const needed = required.get(team);
          if (needed === undefined || pool.count < needed) required.set(team, pool.count);
        });
        if (pools.every(pool => pool.roles.length >= pool.count)) plans.push({ fixed: seated, pools });
      }
    }
  }
  const available = new Map<SetupTeam, number>();
  for (const team of SETUP_TEAMS) {
    available.set(team, ordinary.filter((id) => registry.get(id)?.team === team).length);
  }
  const shortages = SETUP_TEAMS.flatMap((team) => {
    const needed = required.get(team);
    const have = available.get(team) ?? 0;
    return needed !== undefined && have < needed ? [{ team, available: have, required: needed }] : [];
  });
  return { plans, shortages, tooManyModifiers, unresolvable, negativeSlots };
}

function rolesFromPlans(plans: readonly SetupPoolPlan[]): Set<RoleId> {
  return new Set(plans.flatMap((plan) => [
    ...plan.fixed.map((preset) => preset.role), ...plan.pools.flatMap((pool) => pool.count > 0 ? pool.roles : []),
  ]));
}

/** Raw plans for one player count; shared by random distribution and feasibility queries. */
export function poolPlans(script: SetupScript, count: number, registry: CharacterRegistry,
  reservedMinion?: RoleId, fabled?: readonly string[]): SetupPoolPlan[] {
  return [...searchPoolPlans(script, count, registry, reservedMinion, fabled).plans];
}

/** 随机分配也要留下足够的伪装。按角色种类计数，同一身份的多个座位只占一种。 */
function bluffCapacity(script: SetupScript, registry: CharacterRegistry) {
  const good = new Set(script.roles.filter(id => {
    const team = registry.get(id)?.team;
    return team === 'townsfolk' || team === 'outsider';
  }));
  const needsBluffs = (id: RoleId, count: number) => {
    const role = registry.get(id);
    return id === 'snitch' || id === 'summoner'
      || (count >= 7 && role?.team === 'demon' && role.recognition?.bluffs !== false);
  };
  return (count: number, search: PoolPlanSearch) => {
    const base = baseSetupComposition(count)!;
    // 复杂剧本超过自动枚举上限时仍允许手动配角，按标准配比预留。
    if (search.tooManyModifiers) {
      return !script.roles.some(id => needsBluffs(id, count)) || good.size >= base.townsfolk + base.outsider + 3;
    }
    return search.plans.length > 0 && search.plans.every(({ fixed, pools }) => {
      // 全善良开局没有恶魔或爪牙接收伪装，即使告密者可入袋也无需预留。
      if (fixed.some(seat => requiresAllGood(registry.get(seat.role)))) return true;
      if (!fixed.some(seat => needsBluffs(seat.role, count))
        && !pools.some(pool => pool.count && pool.roles.some(id => needsBluffs(id, count)))) return true;
      const used = new Set(fixed.map(seat => seat.role).filter(id => good.has(id)));
      let occupied = used.size;
      for (const pool of pools) {
        const distinct = new Set(pool.roles.filter(id => good.has(id) && !used.has(id)));
        occupied += Math.min(pool.count, distinct.size);
      }
      // 卡扎力先给爪牙座位发善良身份，首夜互认前才替换。
      if (fixed.some(seat => registry.get(seat.role)?.setup?.deferredMinionSetup)) {
        occupied = Math.min(occupied, count - 1 - base.minion);
      }
      return good.size - occupied >= 3;
    });
  };
}

/** A script can support a player count exclusively through an explicit reservation. */
function scriptPlanSearch(script: SetupScript, registry: CharacterRegistry) {
  const enough = bluffCapacity(script, registry);
  const reservable = script.roles.filter(id => isReservableMinion(id, script.roles, registry));
  return (count: number) => {
    const search = searchPoolPlans(script, count, registry);
    if (enough(count, search)) return { search, supported: true };
    for (const id of reservable) {
      const reserved = searchPoolPlans(script, count, registry, id);
      if (enough(count, reserved)) return { search: reserved, supported: true };
    }
    return { search, supported: false };
  };
}

/** 在剧本声明的范围内寻找平台支持的最高人数，允许人数配比有间隔。 */
export function scriptPlayerLimit(script: SetupScript, registry: CharacterRegistry): number | null {
  const search = scriptPlanSearch(script, registry);
  for (let count = Math.min(script.maxPlayers, 15); count >= Math.max(script.minPlayers, 5); count--) {
    if (search(count).supported) return count;
  }
  return null;
}

/** Existing saves may still have a placeholder seat. Do not create any more of them. */
function hasPrematureNeighbor(seats: readonly SetupSeatWithOutsiderAdjustment[], scriptRoles: readonly RoleId[], registry: CharacterRegistry) {
  if (!seats.some(p => registry.get(p.role)?.setup?.rules?.includes('demon-neighbor'))) return false;
  const view = { scriptRoles, seats, registry };
  return seats.some(({ role, seat, choices }) => {
    const character = registry.get(role);
    if (!character) return false;
    const setup = resolveSetupParticipant({ player: { seat, role, alignment: 'good' }, character }, view, choices).character.setup;
    return setup?.noStartingDemon && setup.deferDemonNeighbor;
  });
}

/** Without a seat, query complete pool plans. During manual editing an incomplete
 * table may need several changes, so only enforce constraints on this assignment. */
export function feasibleSetupRoles(script: SetupScript, count: number, registry: CharacterRegistry,
  edit?: { readonly seat: number; readonly presets: readonly SetupSeatWithOutsiderAdjustment[]; readonly reservedMinion?: RoleId;
    readonly fabled?: readonly string[] }): ReadonlySet<RoleId> {
  if (!edit) return rolesFromPlans(poolPlans(script, count, registry));
  const { seat, presets, reservedMinion } = edit;
  const other = presets.filter(preset => preset.seat !== seat);
  const allGood = other.some(p => requiresAllGood(registry.get(p.role)));
  const blocksAllGood = other.some(p => incompatibleWithAllGood(registry.get(p.role)));
  const canSeatDemon = script.roles.some(id => {
    const candidate = registry.get(id);
    return candidate?.team === 'demon' && !candidate.setup?.virtual;
  }) && (other.length < count - 1 || other.some(p => registry.get(p.role)?.team === 'demon'));
  const constraints = registry.interactions?.all().filter(rule => rule.hooks.setupAllowed) ?? [];
  return new Set(script.roles.filter(role => {
    const character = registry.get(role);
    if (!character || character.setup?.virtual || !SETUP_TEAMS.includes(character.team as SetupTeam)) return false;
    if ((allGood && incompatibleWithAllGood(character)) || (blocksAllGood && requiresAllGood(character))) return false;
    const repeated = character.setup?.rules?.some(rule => rule === 'replace-minions-with-self' || rule === 'majority-self');
    if (!repeated && other.filter(preset => preset.role === role).length >= (character.setup?.maxInstances ?? 1)) return false;
    const seats = [...other, { seat, role }];
    if (reservedMinion !== undefined && !canReserveMinion(script, count, seats, registry, reservedMinion)) return false;
    if (hasPrematureNeighbor(seats, script.roles, registry)) return false;
    if (character.setup?.rules?.includes('demon-neighbor') && !canSeatDemon) return false;
    const view = { scriptRoles: script.roles, seats, registry };
    if (constraints.some(rule => rule.hooks.setupAllowed?.(view) === false)) return false;
    const expected = expectedSetupCompositionForSeats(count, seats, registry, script.roles, reservedMinion);
    if (!expected) return true;
    const assigned = other.filter(preset => registry.get(preset.role)?.team === character.team).length;
    return setupCompositions([expected], edit.fabled).some(target => assigned < target[character.team as SetupTeam]);
  }));
}

export interface ScriptFeasibilityPlayerCount {
  readonly players: number;
  readonly playable: boolean;
  readonly reason?: string;
  /** 处于手动配置范围内，但超出了自动规划的搜索上限。 */
  readonly manualOnly?: boolean;
  /** 直接用规划器的缺口，特殊设置和可重复角色都可能改变所需数量。 */
  readonly shortages?: PoolPlanSearch['shortages'];
  readonly roles: readonly RoleId[];
}

export interface ScriptRequirementGap {
  readonly role: RoleId;
  readonly requirement: string;
  readonly prompt: string;
}

export interface ScriptFeasibility {
  /** 允许手动配角的最高人数。超过自动枚举上限时，可能没有对应的自动方案。 */
  readonly playerLimit: number | null;
  readonly players: readonly ScriptFeasibilityPlayerCount[];
  readonly requirementGaps: readonly ScriptRequirementGap[];
}

const SETUP_TEAM_LABELS: Readonly<Record<SetupTeam, string>> = {
  townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔',
};

/**
 * Editor hint only: whether each 5–15 player count has a legal composition and
 * which roles can be seated there, plus script-level requirement gaps. Never
 * blocks saving; start-game validation still uses validateSetup/randomSetupPresets.
 */
export function scriptFeasibility(script: SetupScript, registry: CharacterRegistry): ScriptFeasibility {
  const players: ScriptFeasibilityPlayerCount[] = [];
  const plans = scriptPlanSearch(script, registry);
  let playerLimit: number | null = null;
  for (let count = 5; count <= 15; count += 1) {
    if (count < script.minPlayers || count > script.maxPlayers) {
      players.push({
        players: count, playable: false,
        reason: `剧本人数范围为 ${script.minPlayers}–${script.maxPlayers}`, roles: [],
      });
      continue;
    }
    const { search, supported } = plans(count);
    if (supported) playerLimit = count;
    if (!search.plans.length && !search.tooManyModifiers) {
      players.push({ players: count, playable: false, reason: unplayableReason(search), roles: [], shortages: search.shortages });
    } else if (!supported) {
      players.push({ players: count, playable: false, reason: '场外善良角色不足 3 个。请增加镇民或外来者，留出至少 3 个不同的场外善良身份。', roles: [] });
    } else if (!search.plans.length) {
      players.push({ players: count, playable: false, manualOnly: true, reason: unplayableReason(search), roles: [] });
    } else {
      players.push({ players: count, playable: true, roles: [...rolesFromPlans(search.plans)] });
    }
  }
  return { playerLimit, players, requirementGaps: scriptRequirementGaps(script, registry) };
}

function unplayableReason(search: PoolPlanSearch): string {
  if (search.tooManyModifiers) return '带设置的角色超过 10 个，无法自动规划配比';
  if (search.shortages.length > 0) {
    return search.shortages.map(({ team, available, required }) =>
      `${SETUP_TEAM_LABELS[team]}角色不足（至少需要 ${required} 名，可分配 ${available} 名）`).join('；');
  }
  if (search.unresolvable) return '角色设置无法得到合法配比';
  if (search.negativeSlots) return '角色设置调整后的名额为负';
  return '角色无法组成合法配比';
}

/** A requirement only counts as a gap when no candidate exists for the script at all. */
function scriptRequirementGaps(script: SetupScript, registry: CharacterRegistry): ScriptRequirementGap[] {
  const gaps: ScriptRequirementGap[] = [];
  for (const role of new Set(script.roles)) {
    const character = registry.get(role);
    if (!character) continue;
    for (const requirement of character.setup?.requirements ?? []) {
      if (requirement.kind === 'seat' || requirement.optional) continue;
      let candidates: readonly RoleId[];
      try {
        candidates = requirement.candidates({ scriptRoles: script.roles, seats: [], registry });
      } catch {
        continue;
      }
      if (Array.isArray(candidates) && candidates.length === 0) {
        gaps.push({ role, requirement: requirement.id, prompt: requirement.prompt });
      }
    }
  }
  return gaps;
}
