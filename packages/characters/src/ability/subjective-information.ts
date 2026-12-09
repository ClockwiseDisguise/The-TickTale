import type { GameInformation, JsonValue, PluginContext, SubjectiveInformationForm } from '@ticktale/core';
import { forcedFalseInformation, impaired } from './ability.js';
import { informationEqual, validateFakeInfo } from '../validation/fake-info.js';

export interface SubjectiveAnswer {
  readonly reference: GameInformation;
  readonly message: GameInformation;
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
  const policy = forcedFalseInformation(ctx) ? 'false' : impaired(ctx) ? 'unrestricted' : 'truthful';
  const messages = options.messages ?? options.references;
  const form: SubjectiveInformationForm = { type: 'subjectiveInformation', references: options.references, policy,
    ...(options.messages ? { messages } : {}), ...(options.references.length === 1 && options.defaultReference ? { defaultReference: options.defaultReference } : {}) };
  const schema = { parse(value: unknown): SubjectiveAnswer {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${options.label}：需要参考和实际告知`);
    const input = value as Record<string, unknown>;
    if (Object.keys(input).length !== 2 || !('reference' in input) || !('message' in input)) throw new Error(`${options.label}：需要参考和实际告知`);
    const reference = validateFakeInfo(input.reference);
    if (!options.references.some(candidate => informationEqual(candidate, reference))) throw new Error(`${options.label}：参考不在允许范围内`);
    const message = validateFakeInfo(input.message);
    const allowed = messages.filter(candidate => policy === 'truthful' ? informationEqual(candidate, reference)
      : policy === 'false' ? !informationEqual(candidate, reference) : true);
    if (!allowed.some(candidate => informationEqual(candidate, message))) throw new Error(`${options.label}：实际告知不符合当前能力约束`);
    return { reference, message };
  } };
  const answer = await ctx.storyteller.decide({ type: 'freeform',
    prompt: options.prompt ?? `${options.label}：请核定本次参考，并选择实际告知的信息`, form, schema,
    ...(options.referenceContext ? { reference: options.referenceContext } : {}) });
  return schema.parse(answer);
}

export function recordSubjectiveInformation(ctx: PluginContext, answer: SubjectiveAnswer): void {
  ctx.action.rule({ type: 'information.rulingRecorded', reference: { reference: answer.reference, message: answer.message },
    policy: forcedFalseInformation(ctx) ? 'false' : impaired(ctx) ? 'unrestricted' : 'truthful' });
}

export async function deliverSubjectiveInformation(ctx: PluginContext, answer: SubjectiveAnswer, consideredSeats?: number[]): Promise<void> {
  recordSubjectiveInformation(ctx, answer);
  await ctx.inform(answer.message);
  const forced = forcedFalseInformation(ctx); const malady = impaired(ctx);
  ctx.action.resolve({ outcome: forced || malady ? 'ineffective' : 'effective', referenceMessage: answer.reference,
    ...(consideredSeats ? { consideredSeats } : {}), ...(forced ? { reason: 'vortox' } : malady ? { reason: 'impaired' } : {}) });
}
