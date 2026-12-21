import type { GameInformation, NightContext, RegisteredIdentity, RegistrationPlan, RegistrationPlanChoice, Team } from '@ticktale/core';
import { deliverInformationPlan, type InformationOutcome } from './information-plan.js';
import { confirmAction, forcedFalseInformation, impaired } from './ability.js';
export type TwoPlayersOneRoleInfo = Extract<GameInformation, { type: 'twoPlayersOneRole' }>;
export type FirstNightAbsentInfo = Extract<GameInformation, { type: 'noTownsfolk' | 'noOutsiders' | 'noMinions' }>;
export interface LearnTwoPlayersOneRoleOptions {
  readonly team: Team;
  readonly absentType: FirstNightAbsentInfo['type'];
  readonly roleName: string;
}

/** Solve the selected assertion, rather than registering the whole town in every possible way. */
function firstKnowledgeOutcomes(ctx: NightContext, plan: RegistrationPlan, messages: readonly GameInformation[], options: LearnTwoPlayersOneRoleOptions): { outcomes: InformationOutcome[]; actual?: GameInformation } {
  const actual = plan.queries.map(query => ({ queryId: query.id, identity: query.actual }));
  const truthful = (choices: readonly RegistrationPlanChoice[]) => messages.filter(message => message.type === options.absentType
    ? !choices.some(choice => choice.identity.team === options.team)
    : message.type === 'twoPlayersOneRole' && choices.some(choice => choice.identity.team === options.team && choice.identity.role === message.role
      && message.players.some(player => player.seat === choice.identity.seat)));
  const outcome = (choices: readonly RegistrationPlanChoice[], domain?: readonly GameInformation[]): InformationOutcome => {
    const truth = truthful(choices);
    return { choices, truthful: truth, reference: truth[0] ?? messages[0]!, ...(!truth.length ? { referenceKnown: false as const } : {}), ...(domain ? { messages: domain } : {}) };
  };
  const actualReference = truthful(actual)[0];
  const reference = actualReference ? { actual: actualReference } : {};
  // Malady permits arbitrary information, not arbitrary changes to other players' registrations.
  const forced = forcedFalseInformation(ctx);
  if (impaired(ctx) && !forced) return { outcomes: [outcome(actual)], ...reference };
  const result: InformationOutcome[] = [];
  const replace = (identities: readonly RegisteredIdentity[]) => actual.map(choice => ({ ...choice, identity: identities.find(identity => identity.seat === choice.identity.seat) ?? choice.identity }));
  for (const message of messages) {
    if (message.type === 'twoPlayersOneRole') {
      const matches = (identity: RegisteredIdentity) => identity.team === options.team && identity.role === message.role;
      // For this assertion, all nonmatching identities are equivalent. Prefer the actual
      // identity in each class; the pure candidate list is already ordered that way.
      const candidates = message.players.map(player => {
        const query = plan.queries.find(query => query.targetSeat === player.seat)!;
        return [query.candidates.find(matches), query.candidates.find(identity => !matches(identity))].filter((identity): identity is RegisteredIdentity => !!identity);
      });
      for (const first of candidates[0]!) for (const second of candidates[1]!) {
        if ((matches(first) || matches(second)) === !forced) result.push(outcome(replace([first, second]), [message]));
      }
    } else if (message.type === options.absentType) {
      if (!forced) {
        // Zero is a statement about everyone in play, including dead players.
        const outside = plan.queries.map(query => query.candidates.find(identity => identity.team !== options.team));
        if (outside.every((identity): identity is RegisteredIdentity => !!identity)) result.push(outcome(replace(outside), [message]));
      } else if (actual.some(choice => choice.identity.team === options.team)) {
        result.push(outcome(actual, [message]));
      } else {
        for (const query of plan.queries) {
          const hit = query.candidates.find(identity => identity.team === options.team);
          if (hit) result.push(outcome(replace([hit]), [message]));
        }
      }
    }
  }
  return { outcomes: result, ...reference };
}

/** A whole pair/role assertion stays bound to its query-scoped registration evidence. */
export async function learnTwoPlayersOneRole(ctx: NightContext, options: LearnTwoPlayersOneRoleOptions): Promise<void> {
  await ctx.action.run('information', async () => {
    const players = ctx.players;
    const messages: GameInformation[] = [{ type: options.absentType }];
    const roles = ctx.scriptRoles.filter(role => role.team === options.team || ctx.character?.(role.id)?.registrationTeams?.includes(options.team)).map(role => role.id);
    for (let first = 0; first < players.length; first++) for (let second = first + 1; second < players.length; second++) {
      for (const role of roles) messages.push({ type: 'twoPlayersOneRole', players: [{ seat: players[first]!.seat }, { seat: players[second]!.seat }], role });
    }
    const registration = await ctx.registration.prepare(players.map(player => ({ player, reading: 'role', purpose: 'firstNightInformation' })));
    const { outcomes, actual } = firstKnowledgeOutcomes(ctx, registration, messages, options);
    // 例如涡流在场且剧本没有外来者，图书管理员连一条合法假消息也构造不出。
    if (!outcomes.length && forcedFalseInformation(ctx)) {
      await confirmAction(ctx, { action: 'no-false-information', manualConfirmation: true },
        `${options.roleName}本次必须获得错误信息，但剧本中没有合法的错误选项。请确认跳过本次告知。`);
      ctx.action.resolve({ outcome: 'noChange', reason: 'targetIneligible' });
      return;
    }
    await deliverInformationPlan(ctx, registration, { prompt: options.roleName + '：选择本次告知的两名玩家与角色，或合法的无人信息', defaultOnlyWhenUnique: true,
      messages, outcomes, ...(actual ? { actual } : {}), consideredSeats: players.map(player => player.seat) });
  });
}
