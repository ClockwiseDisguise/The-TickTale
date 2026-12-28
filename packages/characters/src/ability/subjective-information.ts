import { consumeBrew, mischief, previewBrew } from './role-information.js';
import type { GameInformation, JsonValue, PluginContext, SubjectiveInformationForm } from '@ticktale/core';
import { adjustableInformation, forcedFalseInformation, impaired, impairmentCause, informationOverride } from './ability.js';
import { informationEqual, validateFakeInfo } from '../validation/fake-info.js';

export interface SubjectiveAnswer {
  readonly reference?: GameInformation;
  readonly message: GameInformation;
  readonly specified?: true;
}

export interface SubjectiveInformationOptions {
  readonly label: string;
  readonly prompt?: string;
  readonly references: readonly GameInformation[];
  readonly messages?: readonly GameInformation[];
  readonly defaultReference?: GameInformation;
  readonly referenceContext?: JsonValue;
}

/** Both fields are validated against server-owned candidates before anything is recorded. */
export async function decideSubjectiveInformation(ctx: PluginContext, options: SubjectiveInformationOptions): Promise<SubjectiveAnswer> {
  const proposed = previewBrew(ctx,options.messages ?? options.references);
  const brew = proposed && mischief(ctx) && options.references.some(value => informationEqual(value,proposed)) ? undefined : proposed;
  const policy = brew ? 'unrestricted' : forcedFalseInformation(ctx) ? 'false' : adjustableInformation(ctx) ? 'unrestricted' : 'truthful';
  const messages = brew ? [brew] : options.messages ?? options.references;
  const references = brew?.type === 'generalAdvantage' ? [brew] : options.references;
  const form: SubjectiveInformationForm = { type: 'subjectiveInformation', references, policy,
    ...(brew || options.messages ? { messages } : {}), ...(options.references.length === 1 && options.defaultReference ? { defaultReference: options.defaultReference } : {}) };
  // An opinion with no objective reference may be adjudicated directly. Keep
  // validating explicit reference/message pairs from older clients.
  const opinion = options.references.length > 0 && options.references.every(item => item.type === 'generalAdvantage');
  const schema = { parse(value: unknown): SubjectiveAnswer {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${options.label}：需要参考和实际告知`);
    const input = value as Record<string, unknown>;
    if (opinion && Object.keys(input).length === 1 && 'message' in input) {
      const message = validateFakeInfo(input.message);
      if (!messages.some(option => informationEqual(option, message))) throw new Error('答案不在允许范围内');
      return { message };
    }
    if (Object.keys(input).length !== 2 || !('reference' in input) || !('message' in input)) throw new Error(`${options.label}：需要参考和实际告知`);
    const reference = validateFakeInfo(input.reference);
    if (!options.references.some(candidate => informationEqual(candidate, reference))) throw new Error(`${options.label}：参考不在允许范围内`);
    const message = validateFakeInfo(input.message);
    const allowed = messages.filter(candidate => policy === 'truthful' ? informationEqual(candidate, reference)
      : policy === 'false' ? !informationEqual(candidate, reference) : true);
    if (!allowed.some(candidate => informationEqual(candidate, message))) throw new Error(`${options.label}：实际告知不符合当前能力约束`);
    return { reference, message };
  } };
  const impairment = policy === 'unrestricted' ? impairmentCause(ctx) : undefined;
  const reason = brew ? 'niangjiushi' : mischief(ctx) ? 'xionghaizi' : undefined;
  const override = informationOverride(ctx);
  const reference = impairment || reason || override ? { ...(options.referenceContext && typeof options.referenceContext === 'object'
    && !Array.isArray(options.referenceContext) ? options.referenceContext : {}), ...(impairment ? { impairment } : {}),
    ...(reason ? { reason } : {}), ...override } : options.referenceContext;
  const answer = await ctx.storyteller.decide({ type: 'freeform',
    prompt: options.prompt ?? (opinion ? '哪一方占优？' : `${options.label}：请核定本次参考，并选择实际告知的信息`), form, schema,
    ...(reference ? { reference } : {}) });
  return { ...schema.parse(answer), ...(brew ? { specified: true } : {}) };
}

export function recordSubjectiveInformation(ctx: PluginContext, answer: SubjectiveAnswer): void {
  ctx.action.rule({ type: 'information.rulingRecorded', reference: { ...(answer.reference ? { reference: answer.reference } : {}), message: answer.message },
    policy: answer.specified ? 'unrestricted' : forcedFalseInformation(ctx) ? 'false' : adjustableInformation(ctx) ? 'unrestricted' : 'truthful' });
}

export async function deliverSubjectiveInformation(ctx: PluginContext, answer: SubjectiveAnswer, consideredSeats?: number[]): Promise<void> {
  recordSubjectiveInformation(ctx, answer);
  await ctx.inform(answer.message);
  await consumeBrew(ctx);
  const forced = !answer.specified && forcedFalseInformation(ctx);
  const malady = !answer.specified && impaired(ctx);
  const changed = answer.specified && answer.reference && !informationEqual(answer.reference,answer.message);
  ctx.action.resolve({ outcome: forced || malady || changed ? 'ineffective' : 'effective', ...(answer.reference ? { referenceMessage: answer.reference } : {}),
    ...(consideredSeats ? { consideredSeats } : {}), ...(answer.specified ? { reason: 'niangjiushi' } : forced ? { reason: mischief(ctx) ? 'xionghaizi' : 'vortox' } : malady ? { reason: 'impaired' } : {}) });
}
