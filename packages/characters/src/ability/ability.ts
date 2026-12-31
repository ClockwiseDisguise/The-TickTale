import { accurateInformation, informationOverride, mischief } from './role-information.js';
import type { FreeformQuestion, InformationForm, JsonObject, GameInformation, PairInformationForm, PlayerRef, PluginContext, Team } from '@ticktale/core';
import { informationEqual, informationSchema, validateFakeInfo } from '../validation/fake-info.js';
import { pairInformationSchema } from '../validation/pair-information.js';
import { accurateReference, offerMisinformation } from '../table/information.js';
import type { ChooseContext, ChoosePlayerOptions, ChooseRoleOptions } from '@ticktale/core';

export async function choosePlayerAndRole(choose: ChooseContext, player: ChoosePlayerOptions, role: ChooseRoleOptions) {
  if (choose.playerAndRole) return choose.playerAndRole(player, role);
  return { target: await choose.player(player), role: await choose.role(role) };
}
/** Trusted characters read real status; simulated abilities never produce effects. */
export function impaired(ctx: Pick<PluginContext, 'ability' | 'self'>): boolean {
  if (ctx.ability.impaired !== undefined) return ctx.ability.impaired;
  return ctx.ability.mode === 'simulated' || ctx.self.status.drunk || ctx.self.status.poisoned;
}
/** Describe the player's actual condition even when their perceived ability is simulated. */
export function impairmentCause(ctx: Pick<PluginContext, 'ability' | 'self'>) {
  if (ctx.self.status.drunk) return 'drunk';
  if (ctx.self.status.poisoned) return 'poisoned';
  return ctx.ability.mode === 'simulated' ? 'simulated' : undefined;
}
export { informationOverride };
/** Selecting from the full message domain does not itself disable any ability. */
export function adjustableInformation(ctx: PluginContext): boolean {
  return !accurateInformation(ctx) && (impaired(ctx) || !!informationOverride(ctx));
}
/** Vortox overrides malady freedom: the delivered Townsfolk information must be false. */
export function forcedFalseInformation(ctx: PluginContext): boolean {
  if (accurateInformation(ctx) || informationOverride(ctx)) return false;
  return mischief(ctx) || !!ctx.informationPolicy?.falseTownsfolk && (ctx.self.team === 'townsfolk'
    || ctx.ability.mode === 'actual' && ctx.character?.(ctx.ability.role)?.team === 'townsfolk');
}
/** Trusted player snapshots must stay inside plugins. */
export function playerRef(player: PlayerRef): PlayerRef {
  return {
    seat: player.seat, alive: player.alive
  };
}
/** A seat shown back to the chooser always refers to their accepted input. */
export function originalChoice(ctx: Pick<PluginContext, 'choose'>, target: PlayerRef): PlayerRef {
  return ctx.choose.original?.(target) ?? target;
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
  if (forcedFalseInformation(ctx)) {
    await learnFalseInformation(ctx, truth, options);
    return;
  }
  const optional = await offerMisinformation(ctx, () => !accurateInformation(ctx) && !adjustableInformation(ctx)
    && !options?.question && !options?.deception && ('count' in truth || 'yes' in truth || truth.type === 'artistAnswer'
      || (truth.type === 'playerRole' || truth.type === 'executedRole') && ctx.scriptRoles.some(role => role.id !== truth.role)));
  if (optional) {
    await learnFalseInformation(ctx, truth, options, optional);
    await optional.commit();
    return;
  }
  if (!adjustableInformation(ctx) && options?.question) {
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
    const editable = adjustableInformation(ctx);
    const targets = 'player' in truth ? [truth.player.seat] : 'players' in truth ? truth.players.map(player => player.seat) : [...(options?.consideredSeats ?? [])];
    const base = { type: 'information' as const, editable, targets, value: truth };
    const form: InformationForm = truth.type === 'wokeCount' || truth.type === 'evilNeighborCount' || truth.type === 'evilNeighborPairs' ||
      truth.type === 'demonMinionDistance' || truth.type === 'deadEvilCount' || truth.type === 'abilityMalfunctionCount' || truth.type === 'jugglerCount'
      ? {
          ...base,
          shape: 'number',
          field: 'count',
          min: 0,
          max: truth.type === 'jugglerCount' ? 5 : truth.type === 'evilNeighborCount' || truth.type === 'wokeCount' ? 2
            : truth.type === 'demonMinionDistance' ? Math.floor(ctx.players.length / 2)
              : ctx.players.length,
        }
      : truth.type === 'demonAmongTwo' || truth.type === 'demonVoted' || truth.type === 'minionNominated' || truth.type === 'sameAlignment' ? { ...base, shape: 'boolean', field: 'yes' }
      : truth.type === 'playerRole' || truth.type === 'executedRole' ? { ...base, shape: 'role', field: 'role', roles: editable ? ctx.scriptRoles.map(role => role.id) : [truth.role] }
      : { ...base, shape: 'none' };
    const schema = informationSchema(form);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: editable ? '请选择本次告知的信息（可保留真实结果）' : '请确认并发送本次信息', form, schema,
      reference: { reason: impaired(ctx) ? 'malady' : 'information', truth, ...informationOverride(ctx), ...accurateReference(accurateInformation(ctx)) } });
    await ctx.inform(schema.parse(answer));
    ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'effective', referenceMessage: truth,
      ...(options?.consideredSeats ? { consideredSeats: options.consideredSeats } : {}) });
    return;
  }
  if (!adjustableInformation(ctx)) { await ctx.inform(truth); return; }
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
    prompt: '请选择要告知 ' + ctx.self.seat + ' 号玩家的信息，可以保留真实结果。',
    schema,
    ...(form ? {
      form
    } : {}),
    reference: {
      reason: impaired(ctx) ? 'malady' : 'information', truth: JSON.parse(JSON.stringify(truth)), ...informationOverride(ctx), ...accurateReference(accurateInformation(ctx))
    },
  });
  await ctx.inform(schema.parse(lie));
  ctx.action.resolve({
    outcome: impaired(ctx) ? 'ineffective' : 'effective', ...(impaired(ctx) ? { reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' } : {}), ...(!options?.question ? {
      referenceMessage: truth
    } : {}), ...(options?.consideredSeats ? {
      consideredSeats: options.consideredSeats
    } : {})
  });
}

/** Every alternative has the same semantic subject. Changing only a target never makes information false. */
async function learnFalseInformation(ctx: PluginContext, truth: GameInformation, options?: LearnInformationOptions,
  optional?: { readonly reason: string; readonly prompt: string }): Promise<void> {
  if (options?.deception && options.question?.form?.type === 'pairInformation') {
    const real = options.question.form;
    const roles = ctx.scriptRoles.filter(role => role.team === options.deception!.team).map(role => role.id);
    const players = ctx.players.filter(player => player.alive);
    const pairs: PairInformationForm['pairs'][number][] = [];
    for (let first = 0; first < players.length; first++) {
      for (let second = first + 1; second < players.length; second++) {
        const a = players[first]!.seat; const b = players[second]!.seat;
        const correct = real.pairs.find(pair => pair.first === a && pair.second === b || pair.first === b && pair.second === a)?.roles ?? [];
        const falseRoles = roles.filter(role => !correct.includes(role));
        if (falseRoles.length) pairs.push({ first: a, second: b, roles: falseRoles });
      }
    }
    const form: PairInformationForm = { type: 'pairInformation', pairs, allowNone: !real.allowNone, noneType: options.deception.noneType };
    if (!pairs.length && !form.allowNone) throw new Error('涡流：当前剧本没有合法的错误首夜信息');
    const schema = pairInformationSchema(form, players);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: '涡流：选择一条必定错误的信息（每组候选均排除了真实角色命中）', form, schema, reference: { reason: 'vortox', truth } });
    await ctx.inform(schema.parse(answer));
  } else {
    const choices: GameInformation[] = [];
    if ('count' in truth) {
      const max = truth.type === 'wokeCount' || truth.type === 'evilNeighborCount' ? 2 : truth.type === 'jugglerCount' ? 5
        : truth.type === 'demonMinionDistance' ? Math.floor(ctx.players.length / 2) : ctx.players.length;
      for (let count = 0; count <= max; count++) if (count !== truth.count) choices.push({ ...truth, count });
    } else if ('yes' in truth) choices.push({ ...truth, yes: !truth.yes });
    else if (truth.type === 'playerRole' || truth.type === 'executedRole') {
      for (const role of ctx.scriptRoles) if (role.id !== truth.role) choices.push({ ...truth, role: role.id });
    } else if (truth.type === 'artistAnswer') {
      for (const answer of ['yes', 'no'] as const) if (answer !== truth.answer) choices.push({ ...truth, answer });
    } else if (truth.type === 'noExecutionToday') {
      for (const player of ctx.players) for (const role of ctx.scriptRoles) choices.push({ type: 'executedRole', player: informationRef(player), role: role.id });
    } else if (truth.type === 'outsiderRoles') {
      const roles = ctx.scriptRoles.filter(role => role.team === 'outsider').map(role => role.id);
      if (truth.roles.length) choices.push({ type: 'outsiderRoles', roles: [] });
      for (const role of roles) if (truth.roles.length !== 1 || truth.roles[0] !== role) choices.push({ type: 'outsiderRoles', roles: [role] });
    }
    if (!choices.length) throw new Error(`涡流：${truth.type}需要角色专用的错误信息裁定`);
    const targets = 'player' in truth ? [truth.player.seat] : 'players' in truth ? truth.players.map(player => player.seat) : [];
    const form: InformationForm = { type: 'information', shape: 'choice', editable: true, targets, value: truth, choices };
    const schema = informationSchema(form);
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: optional?.prompt ?? '涡流：必须告知错误信息；醉酒或中毒也不能选择真实结果', form, schema, reference: { reason: optional?.reason ?? 'vortox', truth } });
    const message = schema.parse(answer);
    if (informationEqual(message, truth)) throw new Error('本次不能告知真实信息');
    await ctx.inform(message);
  }
  ctx.action.resolve({ outcome: 'ineffective', reason: optional?.reason ?? 'vortox', referenceMessage: truth,
    ...(options?.consideredSeats ? { consideredSeats: options.consideredSeats } : {}) });
}

/** Shared acknowledgment for night effects and later day ceremonies. */
export async function confirmAction(ctx: PluginContext, preview: JsonObject,
  options: string | { readonly prompt?: string; readonly chosenByPlayers?: boolean; readonly impairment?: ReturnType<typeof impairmentCause> } = {},
): Promise<void> {
  // When the storyteller controls a granted ability, they already committed
  // the selection themselves. Keep independent rulings and automatic effects.
  if (ctx.self.seat === 0 && !(typeof options === 'object' && options.chosenByPlayers)
    && (Array.isArray(preview.targets) && preview.targets.length > 0 || preview.outcome === 'passed')) return;
  const { prompt = '请确认这次选择。', impairment: cause } = typeof options === 'string' ? { prompt: options } : options;
  const impairment = preview.impaired === true ? cause ?? impairmentCause(ctx) : undefined;
  await ctx.storyteller.decide({
    type: 'freeform', prompt,
    form: { type: 'confirmation' }, reference: impairment ? { ...preview, impairment } : preview,
    schema: { parse(value: unknown) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || (value as { confirmed?: unknown }).confirmed !== true) throw new Error('confirmation requires { confirmed: true }');
      return { confirmed: true as const };
    } },
  });
}
