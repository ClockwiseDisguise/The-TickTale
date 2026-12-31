import { choicePresentationFor, type ActionPresentationRef, type ChoicePresentation } from '../../action/presentation.js';
import type { DecisionId } from '../../domain/ids.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import type { Role } from '../../domain/role.js';
import type { DecisionGateway } from '../../ports/decision-gateway.js';
import type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  PluginContext,
  SelfPlayerRef,
} from '../../plugin/plugin-context.js';
import type {
  ChoosePlayerQuestion,
  ChooseRoleQuestion,
  PlayerChoiceOrigin,
  PlayerCountRange,
} from '../../storyteller/decision-point.js';
import { EngineContextError } from './runtime.js';
import { maskedChoicePrompt } from './masked-choice.js';
import { canonicalRole, observePlayerChoice, parsePlayerChoices } from './parsing.js';

export function createChooseContext(
  self: SelfPlayerRef,
  gateway: DecisionGateway,
  nextDecisionId: () => DecisionId,
  record: (
    kind: 'player' | 'role',
    selection: { seats: number[] } | { role: string; additionalRoles?: string[] } | undefined,
    presentation?: ActionPresentationRef,
    choicePresentation?: ChoicePresentation
  ) => void,
  selected: (targets: readonly PlayerRef[], options: ChoosePlayerOptions) => Promise<readonly PlayerRef[] | void>,
  origin: PlayerChoiceOrigin = {},
  nextPresentation?: () => ActionPresentationRef,
  review?: (question: ChoosePlayerQuestion | ChooseRoleQuestion, selected: unknown) => Promise<boolean>,
  interactions?: () => PluginContext['interactions'],
  concealSource = false,
  publiclyAlive?: () => readonly number[],
  masked = false,
  tableChoices?: (candidates: readonly PlayerRef[]) => readonly PlayerRef[],
): ChooseContext {
  const originals = new WeakMap<PlayerRef, PlayerRef>();
  async function openPlayerChoice(
    options: ChoosePlayerOptions,
    requested: PlayerCountRange,
    paired?: ChooseRoleOptions,
    rolesFor?: (target: PlayerRef) => readonly Role[],
  ): Promise<{ targets: readonly PlayerRef[]; role?: Role; roles?: readonly Role[] }> {
    const policies = interactions?.();
    const pool = tableChoices?.(options.candidates) ?? options.candidates;
    const legal = policies?.playerChoiceCandidates({ candidates: pool, count: requested.max }) ?? pool;
    const query = { chooserSeat: self.seat, candidates: legal, count: requested.max };
    const requiredSeats = policies?.requiredPlayerSeats(query) ?? [];
    // Player choices here are fixed-size, with an optional pass. A required seat rules out passing.
    const count = requiredSeats.length
      ? { min: requested.allowedCounts ? requested.max : Math.max(requested.min, requiredSeats.length), max: requested.max }
      : requested;
    if (requiredSeats.length && (requiredSeats.length > count.max || new Set(legal.map(p => p.seat)).size < count.min
      || requiredSeats.some(seat => !legal.some(p => p.seat === seat)))) {
      throw new EngineContextError('required players conflict with choice candidates or count');
    }
    const candidates = requiredSeats.length === 1 && count.max === 1 ? legal.filter(p => p.seat === requiredSeats[0]) : legal;
    const assignments = rolesFor && !review ? new Map(candidates.map(target => [target.seat, rolesFor(target)])) : undefined;
    const valid = (targets: readonly PlayerRef[]) => requiredSeats.every(seat => targets.some(p => p.seat === seat))
      && policies?.validatePlayerChoice(targets, query) !== false;
    // The original optional prompt may still offer a pass (e.g. charge). Keep other clients' instructions consistent.
    const prompt = masked ? maskedChoicePrompt(self.seat, candidates, count, requiredSeats, publiclyAlive?.())
      : requiredSeats.length && requested.min === 0
      ? `请${count.max > 1 ? '依次' : ''}选择 ${count.min === count.max ? count.max : count.min + '–' + count.max} 名玩家，必须选中${requiredSeats.map(seat => seat + '号').join('、')}。`
      : concealSource ? count.max === 1 ? '请选择一名玩家' : `请选择 ${count.max} 名玩家` : options.prompt;
    let reselect = false;
    for (;;) {
      const disclosed = publiclyAlive?.();
      const question: ChoosePlayerQuestion = {
        ...(nextPresentation ? { presentation: nextPresentation() } : {}),
        ...origin,
        ...(!masked && choicePresentationFor(options, concealSource)),
        actorSeat: self.seat, roleId: self.role,
        type: 'choosePlayer',
        prompt: reselect ? `请重新进行选择。${prompt}` : prompt,
        ...(reselect ? { reselect: true } : {}),
        candidates: candidates.map(({ seat, alive }) => ({ seat, alive: disclosed?.includes(seat) ?? alive })),
        ...(paired && !review ? { pairedRoles: paired.candidates } : {}),
        ...(assignments ? { roleAssignments: Array.from(assignments, ([seat, pool]) => ({ seat, roles: pool.map(r => r.id) })) } : {}),
        ...(requiredSeats.length ? { requiredSeats } : {}),
        count: structuredClone(count),
      };
      const answer = await gateway.open<ChoosePlayerQuestion, readonly PlayerRef[] | { targets: readonly PlayerRef[]; role?: Role; roles?: readonly Role[] }>({
        kind: 'choose',
        ownerSeat: self.seat,
        id: nextDecisionId(),
        question,
        parse: (answer) => {
          // A seat-only answer remains valid for clients that ask for the roles separately.
          if (assignments && answer && typeof answer === 'object' && !Array.isArray(answer)) {
            if (!('seats' in answer) || !Array.isArray(answer.seats) || !answer.seats.every(Number.isInteger)
              || !('roles' in answer) || !Array.isArray(answer.roles) || answer.roles.length !== answer.seats.length
              || !answer.roles.every(id => typeof id === 'string') || new Set(answer.roles).size !== answer.roles.length)
              throw new EngineContextError('invalid role assignments');
            const targets = parsePlayerChoices(answer.seats, candidates, count);
            if (!valid(targets)) throw new EngineContextError('choice violates an active constraint');
            const roles = answer.roles.map((id, i) => canonicalRole(id, assignments.get(targets[i]!.seat)!));
            return { targets, roles };
          }
          const pair = question.pairedRoles && answer && typeof answer === 'object' && 'seats' in answer && 'role' in answer ? answer : undefined;
          if (pair && (!Array.isArray(pair.seats) || !pair.seats.every(Number.isInteger) || typeof pair.role !== 'string'))
            throw new EngineContextError('invalid paired player and role choice');
          const targets = parsePlayerChoices(pair ? pair.seats : answer, candidates.map(({ seat, alive }) => ({ seat, alive })), count);
          if (!valid(targets)) throw new EngineContextError('choice violates an active constraint');
          return pair ? { targets, role: canonicalRole(pair.role, question.pairedRoles!) } : targets;
        },
      });
      const picked = 'targets' in answer ? answer.targets : answer;
      if (review && !await review(question, picked)) {
        reselect = true;
        continue;
      }
      if (!valid(picked)) throw new EngineContextError('reviewed choice violates an active constraint');
      record('player', picked.length ? { seats: picked.map(p => p.seat) } : undefined, question.presentation, choicePresentationFor(question));
      const effective = await observePlayerChoice(options, picked, selected);
      effective.forEach((target, i) => {
        if (target !== picked[i]) originals.set(target, picked[i]!);
      });
      if (!('targets' in answer)) return { targets: effective };
      if (answer.role) {
        record('role', { role: answer.role.id }, nextPresentation?.(), masked ? {} : choicePresentationFor(paired!, concealSource));
      }
      answer.roles?.forEach((role, index) => record('role', { role: role.id }, nextPresentation?.(),
        masked ? {} : { choiceOperation: 'assign', choiceIndex: index + 1, choiceTotal: picked.length }));
      return { ...answer, targets: effective };
    }
  }

  function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional: true },
  ): Promise<PlayerRef | undefined>;
  function choosePlayer(options: ChoosePlayerOptions): Promise<PlayerRef>;
  async function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional?: boolean },
  ): Promise<PlayerRef | undefined> {
    const count: PlayerCountRange = options.optional
      ? { min: 0, max: 1 }
      : { min: 1, max: 1 };
    const { targets: picked } = await openPlayerChoice(options, count);
    return picked[0];
  }

  function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  function choosePlayers(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  async function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional?: boolean },
  ): Promise<readonly PlayerRef[] | undefined> {
    const count: PlayerCountRange = options.minCount !== undefined ? { min: options.minCount, max: options.count } : {
      min: options.optional ? 0 : options.count,
      max: options.count,
      ...(options.optional && options.count > 1 ? { allowedCounts: [0, options.count] } : {}),
    };
    const { targets: picked } = await openPlayerChoice(options, count);
    return picked.length === 0 && options.optional ? undefined : picked;
  }

  function chooseRole(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  function chooseRole(options: ChooseRoleOptions): Promise<Role>;
  async function chooseRole(
    options: ChooseRoleOptions & { readonly optional?: boolean },
  ): Promise<Role | undefined> {
    return (await selectRoles(options))[0];
  }
  async function selectRoles(options: ChooseRoleOptions & { readonly optional?: boolean }, roleSets?: ChooseRoleQuestion['roleSets']): Promise<Role[]> {
    let reselect = false;
    for (;;) {
      const prompt = concealSource ? '请选择一个角色' : options.prompt;
      const question: ChooseRoleQuestion = {
        ...(nextPresentation ? { presentation: nextPresentation() } : {}),
        ...origin,
        ...(!masked && choicePresentationFor(options, concealSource)),
        actorSeat: self.seat, roleId: self.role,
        type: 'chooseRole',
        optional: options.optional === true,
        ...(roleSets && !review ? { roleSets } : {}),
        prompt: reselect ? `请重新进行选择。${prompt}` : prompt,
        ...(reselect ? { reselect: true } : {}),
        candidates: options.candidates,
      };
      const picked = await gateway.open<ChooseRoleQuestion, Role[]>({
        kind: 'choose',
        ownerSeat: self.seat,
        id: nextDecisionId(),
        question,
        parse: (answer) => {
          if (question.roleSets && Array.isArray(answer)) {
            if (!answer.length || !answer.every(id => typeof id === 'string') || new Set(answer).size !== answer.length
              || !question.roleSets.some(set => set.count === answer.length && answer.every(id => set.roles.includes(id)))) {
              throw new EngineContextError('invalid role set');
            }
            return answer.map(id => canonicalRole(id, options.candidates));
          }
          if (answer === null || answer === undefined) {
            if (options.optional) {
              return [];
            }
            throw new EngineContextError('role choice requires an answer');
          }
          return [canonicalRole(answer, options.candidates)];
        },
      });
      const [first, ...rest] = picked;
      if (review && !await review(question, first)) {
        reselect = true;
        continue;
      }
      record('role', first ? { role: first.id, ...(rest.length ? { additionalRoles: rest.map(r => r.id) } : {}) } : undefined,
        question.presentation, choicePresentationFor(question));
      return picked;
    }
  }

  return { player: choosePlayer, players: choosePlayers, role: chooseRole,
    original: target => originals.get(target) ?? target,
    roleSet(options, sets) { return selectRoles({ ...options, optional: true }, sets); },
    assignRoles(options, rolesFor) {
      return openPlayerChoice({ ...options, choiceOperation: 'assign' }, { min: options.count, max: options.count }, undefined, rolesFor);
    },
    async playerAndRole(player, role) {
      const result = await openPlayerChoice(player, { min: 1, max: 1 }, role);
      return { target: result.targets[0]!, role: result.role ?? await chooseRole(role) };
    },
  };
}
