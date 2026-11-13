import type { FreeformQuestion, InformationForm, JsonValue, LearnQuery, PairInformationForm, PlayerRef, PluginContext, Team } from '@ticktale/core';
import { informationSchema, validateFakeInfo } from '../validation/fake-info.js';
import { pairInformationSchema } from '../validation/pair-information.js';

/** Trusted characters read real status; simulated abilities never produce effects. */
export function impaired(ctx: PluginContext): boolean {
  return ctx.ability.mode === 'simulated' || ctx.self.status.drunk || ctx.self.status.poisoned;
}

/** Trusted player snapshots must stay inside plugins. */
export function playerRef(player: PlayerRef): PlayerRef {
  return { seat: player.seat, alive: player.alive };
}

export interface LearnInformationOptions {
  readonly question?: FreeformQuestion<LearnQuery>;
  readonly deception?: { readonly type: 'pairInformation'; readonly team: Team; readonly noneType: string; readonly exclude: readonly number[] };
}

/** Characters decide how impairment changes their output. Core delivers the resulting information. */
export async function learnInformation(ctx: PluginContext, truth: LearnQuery, options?: LearnInformationOptions): Promise<void> {
  if (!impaired(ctx) && options?.question) {
    await ctx.learn(await ctx.storyteller.decide(options.question));
    return;
  }
  // Spy's dedicated capability and editor belong to its own workflow.
  if (truth.type !== 'grimoire' && !options?.deception) {
    const editable = impaired(ctx);
    const targets = truth.player && typeof truth.player === 'object' && !Array.isArray(truth.player) && 'seat' in truth.player
      ? [Number(truth.player.seat)] : Array.isArray(truth.players) ? truth.players.map(player => Number((player as { seat: number }).seat)) : [];
    const base = { type: 'information' as const, editable, targets, value: truth };
    const form: InformationForm = truth.type === 'evilNeighborCount' || truth.type === 'evilNeighborPairs'
      ? { ...base, shape: 'number', field: 'count', min: 0, max: truth.type === 'evilNeighborCount' ? 2 : ctx.players.length }
      : truth.type === 'demonAmongTwo' ? { ...base, shape: 'boolean', field: 'yes' }
      : truth.type === 'playerRole' || truth.type === 'executedRole' ? { ...base, shape: 'role', field: 'role', roles: editable ? ctx.scriptRoles.map(role => role.id) : [String(truth.role)] }
      : { ...base, shape: 'none' };
    const schema = informationSchema(form);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: editable ? '请选择本次告知的信息（可保留真实结果）' : '请确认并发送本次信息', form, schema,
      reference: { reason: editable ? 'malady' : 'information', truth } });
    await ctx.learn(schema.parse(answer));
    return;
  }
  if (!impaired(ctx)) { await ctx.learn(truth); return; }
  let form: PairInformationForm | undefined;
  let schema = { parse: validateFakeInfo };
  if (options?.deception) {
    const policy = options.deception;
    const candidates = ctx.players.filter(player => player.alive && !policy.exclude.includes(player.seat));
    const roles = ctx.scriptRoles.filter(role => role.team === policy.team).map(role => role.id);
    const pairs: PairInformationForm['pairs'][number][] = [];
    for (let first = 0; first < candidates.length; first++) {
      for (let second = first + 1; second < candidates.length; second++) {
        if (roles.length) pairs.push({ first: candidates[first]!.seat, second: candidates[second]!.seat, roles });
      }
    }
    form = { type: 'pairInformation', pairs, allowNone: true, noneType: policy.noneType };
    schema = pairInformationSchema(form, candidates);
  }
  const lie = await ctx.storyteller.decide({
    type: 'freeform',
    prompt: '座位 ' + ctx.self.seat + ' 的玩家醉了或中了毒，能力本应告诉他：' + JSON.stringify(truth) + '。请编一条同形状、听起来合理且满足登记约束的假信息。',
    schema,
    ...(form ? { form } : {}),
    reference: { reason: 'malady', truth: JSON.parse(JSON.stringify(truth)) },
  });
  await ctx.learn(schema.parse(lie));
}

/** Shared acknowledgment for night effects and later day ceremonies. */
export async function confirmAction(ctx: PluginContext, preview: JsonValue): Promise<void> {
  await ctx.storyteller.decide({
    type: 'freeform', prompt: '请确认本次行动；执行时将重新检查状态与保护',
    form: { type: 'confirmation' }, reference: preview,
    schema: { parse(value: unknown) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || (value as { confirmed?: unknown }).confirmed !== true) throw new Error('confirmation requires { confirmed: true }');
      return { confirmed: true as const };
    } },
  });
}
