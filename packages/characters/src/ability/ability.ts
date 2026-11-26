import type { FreeformQuestion, InformationForm, JsonValue, GameInformation, PairInformationForm, PlayerRef, PluginContext, Team } from '@ticktale/core';
import { informationSchema, validateFakeInfo } from '../validation/fake-info.js';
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
  if (!impaired(ctx) && options?.question) {
    const message = options?.question ? await ctx.storyteller.decide(options.question) : truth;
    await ctx.inform(message);
    ctx.action.resolve({
      outcome: 'effective', referenceMessage: message, ...(options?.consideredSeats ? {
        consideredSeats: options.consideredSeats
      } : {})
    });
    return;
  }
  // Spy's dedicated capability and editor belong to its own workflow.
  if (!options?.deception) {
    const editable = impaired(ctx);
    const targets = 'player' in truth ? [truth.player.seat] : 'players' in truth ? truth.players.map(player => player.seat) : [];
    const base = { type: 'information' as const, editable, targets, value: truth };
    const form: InformationForm = truth.type === 'wokeCount' || truth.type === 'evilNeighborCount' || truth.type === 'evilNeighborPairs' ||
      truth.type === 'demonMinionDistance' || truth.type === 'deadEvilCount'
      ? {
          ...base,
          shape: 'number',
          field: 'count',
          min: 0,
          max: truth.type === 'evilNeighborCount' || truth.type === 'wokeCount' ? 2
            : truth.type === 'demonMinionDistance' ? Math.floor(ctx.players.length / 2)
              : ctx.players.length,
        }
      : truth.type === 'demonAmongTwo' ? { ...base, shape: 'boolean', field: 'yes' }
      : truth.type === 'playerRole' || truth.type === 'executedRole' ? { ...base, shape: 'role', field: 'role', roles: editable ? ctx.scriptRoles.map(role => role.id) : [truth.role] }
      : { ...base, shape: 'none' };
    const schema = informationSchema(form);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: editable ? '请选择本次告知的信息（可保留真实结果）' : '请确认并发送本次信息', form, schema,
      reference: { reason: editable ? 'malady' : 'information', truth } });
    await ctx.inform(schema.parse(answer));
    ctx.action.resolve({ outcome: editable ? 'ineffective' : 'effective', referenceMessage: truth,
      ...(options?.consideredSeats ? { consideredSeats: options.consideredSeats } : {}) });
    return;
  }
  if (!impaired(ctx)) { await ctx.inform(truth); return; }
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

/** Shared acknowledgment for night effects and later day ceremonies. */
export async function confirmAction(ctx: PluginContext, preview: JsonValue, prompt = '请确认本次行动；执行时将重新检查状态与保护'): Promise<void> {
  await ctx.storyteller.decide({
    type: 'freeform', prompt,
    form: { type: 'confirmation' }, reference: preview,
    schema: { parse(value: unknown) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || (value as { confirmed?: unknown }).confirmed !== true) throw new Error('confirmation requires { confirmed: true }');
      return { confirmed: true as const };
    } },
  });
}
