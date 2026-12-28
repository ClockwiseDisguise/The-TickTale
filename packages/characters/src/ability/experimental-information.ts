import { mischief, takeBrew } from './role-information.js';
import type { CharacterHooks, GameInformation, InformationForm, NightAction, NightContext } from '@ticktale/core';
import { informationEqual, informationSchema } from '../validation/fake-info.js';
import { decideSubjectiveInformation, deliverSubjectiveInformation } from './subjective-information.js';
import { adjustableInformation, forcedFalseInformation, impaired, informationOverride } from './ability.js';

/** The storyteller sees only complete, authorized information candidates. */
async function selectInformation(ctx: NightContext, prompt: string, choices: readonly GameInformation[], reference?: GameInformation): Promise<GameInformation> {
  const first = choices[0];
  if (!first) throw new Error(`${prompt}：没有符合当前信息规则的候选`);
  const form: InformationForm = { type: 'information', shape: 'choice', editable: choices.length > 1,
    targets: [], value: first, choices };
  const schema = informationSchema(form);
  const answer = await ctx.storyteller.decide({ type: 'freeform', prompt, form, schema,
    ...(reference ? { reference: { reason: forcedFalseInformation(ctx) ? 'vortox' : impaired(ctx) ? 'malady' : 'information', truth: reference, ...informationOverride(ctx) } } : {}) });
  return schema.parse(answer);
}

interface InformationCandidates {
  readonly label: string;
  readonly all: readonly GameInformation[];
  readonly truthful: readonly GameInformation[];
  readonly consideredSeats?: number[];
  /** Arbitrary information makes no truth claim, including Shugenja ties. */
  readonly arbitrary?: boolean;
  /** A subjective reference has already been selected by the storyteller. */
  readonly selectedReference?: GameInformation;
}

/** Evaluate truth over the whole candidate set, rather than one preferred answer. */
export async function deliverExperimentalInformation(ctx: NightContext, options: InformationCandidates): Promise<void> {
  const malady = impaired(ctx);
  const forced = forcedFalseInformation(ctx) && !options.arbitrary;
  const truthful = (message: GameInformation) => options.truthful.some(candidate => informationEqual(candidate, message));
  const adjustable = adjustableInformation(ctx);
  const choices = forced ? options.all.filter(message => !truthful(message)) : adjustable || options.arbitrary ? options.all : options.truthful;
  const brew = await takeBrew(ctx,options.all,options.arbitrary ? [] : options.truthful);
  const message = brew ?? (options.selectedReference && !adjustable && !forced ? options.selectedReference
    : await selectInformation(ctx, `${options.label}：选择本次告知的信息`, choices, options.selectedReference ?? options.truthful[0]));
  const reference = truthful(message) ? message : options.selectedReference ?? options.truthful[0];
  await ctx.inform(message);
  ctx.action.resolve({ outcome: brew ? truthful(message) ? 'effective' : 'ineffective' : malady || forced ? 'ineffective' : 'effective',
    ...(reference ? { referenceMessage: reference } : {}),
    ...(options.consideredSeats ? { consideredSeats: options.consideredSeats } : {}),
    ...(brew ? { reason: 'niangjiushi' } : forced ? { reason: mischief(ctx) ? 'xionghaizi' : 'vortox' } : malady ? { reason: 'impaired' } : {}) });
}

/** General / High Priestess first establish a private, fresh judgement of truth. */
export async function learnSubjectiveInformation(ctx: NightContext, label: string, all: readonly GameInformation[]): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('information', async () => {
    const answer = await decideSubjectiveInformation(ctx, { label, references: all });
    await deliverSubjectiveInformation(ctx, answer, ctx.players.map(player => player.seat));
  });
}

/** "You start knowing" belongs to the ability's first night, including new roles. */
export function firstInformationHooks(key: string, order: number, learn: NightAction): CharacterHooks {
  const act: NightAction = async ctx => {
    if (!ctx.self.alive || !ctx.ability.active || ctx.state[key]) return;
    await learn(ctx);
    await ctx.update(draft => { draft.state[key] = true; });
  };
  return {
    onFirstNight: act,
    onNightSchedule: view => view.self.alive && view.ability.active && !view.state[key] && (view.nightNumber > 1 || view.revived)
      ? [{ order, onRevival: 'immediate', action: act }] : [],
    onRevived: async ctx => { await ctx.update(draft => { delete draft.state[key]; }); },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state[key]; }); },
  };
}
