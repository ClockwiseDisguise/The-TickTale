import type { FreeformQuestion, GameInformation, PairInformationForm, PlayerRef, PluginContext, Team } from '@ticktale/core';
import { validateFakeInfo } from '../validation/fake-info.js';
import { pairInformationSchema } from '../validation/pair-information.js';
/** Trusted characters read real status; simulated abilities never produce effects. */
export function impaired(ctx: PluginContext): boolean {
  return ctx.ability.mode === 'simulated' || ctx.self.status.drunk || ctx.self.status.poisoned;
}
/** Trusted player snapshots must stay inside plugins. */
export function playerRef(player: PlayerRef): PlayerRef {
  return {
    seat: player.seat, alive: player.alive
  };
}
/** Information references expose only the announced seat. */
export function informationRef(player: Pick<PlayerRef, 'seat'>): {
  seat: number;
} {
  return {
    seat: player.seat
  };
}
export interface LearnInformationOptions {
  readonly consideredSeats?: number[];
  readonly question?: FreeformQuestion<GameInformation>;
  readonly deception?: {
    readonly type: 'pairInformation';
    readonly team: Team;
    readonly noneType: string;
    readonly exclude: readonly number[];
  };
}
/** Characters decide how impairment changes their output. Core delivers the resulting information. */
export async function learnInformation(ctx: PluginContext, truth: GameInformation, options?: LearnInformationOptions): Promise<void> {
  if (!impaired(ctx)) {
    const message = options?.question ? await ctx.storyteller.decide(options.question) : truth;
    await ctx.inform(message);
    ctx.action.resolve({
      outcome: 'effective', referenceMessage: message, ...(options?.consideredSeats ? {
        consideredSeats: options.consideredSeats
      } : {})
    });
    return;
  }
  let form: PairInformationForm | undefined;
  let schema = {
    parse: validateFakeInfo
  };
  if (options?.deception) {
    const policy = options.deception;
    const candidates = ctx.players.filter(player => player.alive && !policy.exclude.includes(player.seat));
    const roles = ctx.scriptRoles.filter(role => role.team === policy.team).map(role => role.id);
    const pairs: PairInformationForm['pairs'][number][] = [];
    for (let first = 0; first < candidates.length; first++) {
      for (let second = first + 1; second < candidates.length; second++) {
        if (roles.length)
          pairs.push({
            first: candidates[first]!.seat, second: candidates[second]!.seat, roles
          });
      }
    }
    form = {
      type: 'pairInformation', pairs, allowNone: true, noneType: policy.noneType
    };
    schema = pairInformationSchema(form, candidates);
  }
  const lie = await ctx.storyteller.decide({
    type: 'freeform',
    prompt: '座位 ' + ctx.self.seat + ' 的玩家醉了或中了毒，能力本应告诉他：' + JSON.stringify(truth) + '。请编一条同形状、听起来合理且满足登记约束的假信息。',
    schema,
    ...(form ? {
      form
    } : {}),
    reference: {
      reason: 'malady', truth: JSON.parse(JSON.stringify(truth))
    },
  });
  await ctx.inform(schema.parse(lie));
  ctx.action.resolve({
    outcome: 'ineffective', reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired', ...(!options?.question ? {
      referenceMessage: truth
    } : {}), ...(options?.consideredSeats ? {
      consideredSeats: options.consideredSeats
    } : {})
  });
}
