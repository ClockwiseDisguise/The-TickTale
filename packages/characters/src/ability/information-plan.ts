import { accurateInformation, consumeBrew, mischief, previewBrew } from './role-information.js';
import type {
  GameInformation, InformationOption, InformationPlan, InformationPlanAnswer, InformationPlanForm,
  PluginContext, RegisteredIdentity, RegistrationPlan, RegistrationPlanChoice,
} from '@ticktale/core';
import { forcedFalseInformation, impaired, impairmentCause, informationOverride } from './ability.js';
import { informationEqual } from '../validation/fake-info.js';
import { accurateReference, offerMisinformation } from '../table/information.js';

export interface InformationOutcome {
  readonly reference: GameInformation;
  readonly truthful?: readonly GameInformation[];
  /** A filter or mandatory registration can remove the unmodified reading from the draft. */
  readonly unmodified?: { readonly truthful: readonly GameInformation[]; readonly arbitrary?: boolean };
  /** For a mixed reading, check which individual changes are actually needed. */
  readonly withoutChange?: (queryId: string) => { readonly truthful: readonly GameInformation[]; readonly arbitrary?: boolean };
  /** A role-specific solver may bind evidence to only the assertions it solved. */
  readonly messages?: readonly GameInformation[];
  readonly arbitrary?: boolean;
  readonly referenceKnown?: false;
  readonly choices: readonly RegistrationPlanChoice[];
}

const identityKey = (value: RegisteredIdentity) => `${value.seat}:${value.role}:${value.team}:${value.alignment}`;
const choiceKey = (choices: readonly RegistrationPlanChoice[]) => choices.map(choice => `${choice.queryId}=${identityKey(choice.identity)}`).join('|');

/** Answers name server options only; the client cannot author either information or registrations. */
export function resolveInformationPlanAnswer(plan: InformationPlan, value: unknown): InformationOption {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要本次信息计划的答案');
  const answer = value as Record<string, unknown>;
  if (Object.keys(answer).some(key => !['planId', 'revision', 'optionId', 'registrationVariantId'].includes(key))) throw new Error('信息计划答案含未知字段');
  if (answer.planId !== plan.id || answer.revision !== plan.revision) throw new Error('stale information plan');
  const option = plan.options.find(candidate => candidate.id === answer.optionId);
  if (!option) throw new Error('unknown information option');
  const variant = answer.registrationVariantId ?? plan.defaultVariantByOption[option.id];
  if (option.registrationVariantIds.length && (typeof variant !== 'string' || !option.registrationVariantIds.includes(variant))) throw new Error('invalid registration variant');
  if (!option.registrationVariantIds.length && answer.registrationVariantId !== undefined) throw new Error('unexpected registration variant');
  return option;
}

/** Each query is independent; duplicate logical reads were already deduplicated by prepare. */
export async function registrationOutcomesByQuery(ctx: PluginContext, plan: RegistrationPlan, evaluate: (identities: ReadonlyMap<string, RegisteredIdentity>) => GameInformation | readonly GameInformation[] | { readonly truthful: readonly GameInformation[]; readonly arbitrary: boolean }, fallback?: GameInformation,
  equivalenceKey?: (identity: RegisteredIdentity) => string): Promise<InformationOutcome[]> {
  // Only the caller knows which identity dimensions its evaluator actually reads.
  // Keep the first (actual, when possible) authorized identity in each equivalent class.
  const candidates = new Map(plan.queries.map(query => [query.id, equivalenceKey
    ? query.candidates.filter((identity, index, values) => values.findIndex(value => equivalenceKey(value) === equivalenceKey(identity)) === index)
    : query.candidates]));
  // Budget the transmitted evidence as well as the number of result options. No legal draft is truncated.
  const budget = Math.max(1, Math.floor(128 / Math.max(1, [...candidates.values()].filter(values => values.length > 1).length)));
  const product = () => [...candidates.values()].reduce((count, values) => count * values.length, 1);
  const current = async () => {
    const refreshed = await ctx.registration.prepare(plan.queries.map(query => ({ player: ctx.players.find(player => player.seat === query.targetSeat)!, reading: query.reading,
      ...(query.purpose ? { purpose: query.purpose } : {}) })), { queryId: plan.id,
      ...(plan.queries[0]?.scope.eventRecordId ? { eventRecordId: plan.queries[0].scope.eventRecordId } : {}) });
    if (refreshed.revision !== plan.revision || refreshed.authorityRevision !== plan.authorityRevision) throw new Error('stale information plan');
  };
  while (product() > budget) {
    await current();
    const query = [...plan.queries].filter(query => candidates.get(query.id)!.length > 1)
      .sort((a, b) => candidates.get(b.id)!.length - candidates.get(a.id)!.length || a.targetSeat - b.targetSeat)[0]!;
    const values = candidates.get(query.id)!;
    const schema = { parse(value: unknown): { planId: string; revision: number; queryId: string; candidateIndex: number } {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要候选筛选答案');
      const answer = value as Record<string, unknown>;
      if (Object.keys(answer).length !== 4 || answer.planId !== plan.id || answer.revision !== plan.revision || answer.queryId !== query.id
        || !Number.isSafeInteger(answer.candidateIndex) || Number(answer.candidateIndex) < 0 || Number(answer.candidateIndex) >= values.length) throw new Error('invalid information filter');
      return { planId: plan.id, revision: plan.revision, queryId: query.id, candidateIndex: Number(answer.candidateIndex) };
    } };
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: `这次把${query.targetSeat}号视为哪种${query.reading === 'alignment' ? '阵营' : '身份'}？`,
      form: { type: 'informationPlanFilter', planId: plan.id, revision: plan.revision, queryId: query.id, targetSeat: query.targetSeat, reading: query.reading, candidates: values }, schema });
    await current();
    candidates.set(query.id, [values[answer.candidateIndex]!]);
  }
  const read = (identities: ReadonlyMap<string, RegisteredIdentity>) => {
    const result = evaluate(identities);
    const truthful = Array.isArray(result) ? result as readonly GameInformation[] : 'truthful' in result ? result.truthful : [result as GameInformation];
    return { truthful, ...('arbitrary' in result ? { arbitrary: result.arbitrary } : {}) };
  };
  const unmodified = plan.queries.some(query => !candidates.get(query.id)!.some(value => identityKey(value) === identityKey(query.actual)))
    ? read(new Map(plan.queries.map(query => [query.id, query.actual]))) : undefined;
  const results: InformationOutcome[] = [];
  const visit = (index: number, choices: RegistrationPlanChoice[], identities: Map<string, RegisteredIdentity>) => {
    const query = plan.queries[index];
    if (!query) {
      const result = read(identities);
      const reference = result.truthful[0] ?? fallback;
      const withoutChange = (queryId: string) => read(new Map(identities).set(queryId, plan.queries.find(query => query.id === queryId)!.actual));
      if (reference) results.push({ reference, ...result, choices, withoutChange, ...(unmodified ? { unmodified } : {}), ...(!result.truthful.length ? { referenceKnown: false as const } : {}) });
      return;
    }
    for (const identity of candidates.get(query.id)!) {
      if (query.linkedAlternative && plan.queries.some(other => other.targetSeat === query.targetSeat
        && other.linkedAlternative && identities.has(other.id)
        && (identityKey(identities.get(other.id)!) === identityKey(other.linkedAlternative))
          !== (identityKey(identity) === identityKey(query.linkedAlternative!)))) continue;
      const next = new Map(identities); next.set(query.id, identity);
      visit(index + 1, [...choices, { queryId: query.id, identity }], next);
    }
  };
  visit(0, [], new Map());
  return results;
}

/** Seat evaluators are only valid when each seat has one logical read. */
export async function registrationOutcomes(ctx: PluginContext, plan: RegistrationPlan, evaluate: (identities: ReadonlyMap<number, RegisteredIdentity>) => GameInformation,
  equivalenceKey?: (identity: RegisteredIdentity) => string): Promise<InformationOutcome[]> {
  if (new Set(plan.queries.map(query => query.targetSeat)).size !== plan.queries.length) throw new Error('Repeated seats require query-scoped information evaluation');
  return registrationOutcomesByQuery(ctx, plan, identities => evaluate(new Map(plan.queries.map(query => [query.targetSeat, identities.get(query.id)!]))), undefined, equivalenceKey);
}

/** All truthful messages stay bound to one complete registration variant. */
export async function planInformation(ctx: PluginContext, options: {
  readonly prompt: string;
  readonly defaultOnlyWhenUnique?: true;
  readonly registrationEquivalence?: (identity: RegisteredIdentity) => string;
  readonly reads: Parameters<PluginContext['registration']['prepare']>[0];
  readonly referenceDetails?: Record<string, unknown>;
  readonly evaluate: (identities: ReadonlyMap<number, RegisteredIdentity>) => readonly GameInformation[] | { readonly truthful: readonly GameInformation[]; readonly arbitrary: boolean };
  readonly messages: readonly GameInformation[];
  readonly consideredSeats?: number[];
}): Promise<GameInformation> {
  const registration = await ctx.registration.prepare(options.reads);
  if (new Set(registration.queries.map(query => query.targetSeat)).size !== registration.queries.length) throw new Error('Repeated seats require query-scoped information evaluation');
  const evaluate = (identities: ReadonlyMap<string, RegisteredIdentity>) => options.evaluate(new Map(registration.queries.map(query => [query.targetSeat, identities.get(query.id)!])));
  const actualResult = evaluate(new Map(registration.queries.map(query => [query.id, query.actual])));
  const truths = 'truthful' in actualResult ? actualResult.truthful : actualResult;
  const actual = truths[0];
  const outcomes = await registrationOutcomesByQuery(ctx, registration, evaluate, options.messages[0], options.registrationEquivalence);
  // The first example alone cannot distinguish a unique answer from a tie.
  return deliverInformationPlan(ctx, registration, { ...options, outcomes, ...(actual ? { actual } : {}),
    referenceDetails: { ...options.referenceDetails, truthCount: truths.length } });
}

/** The gateway validates the whole draft before this function commits registration and delivers. */
export async function deliverInformationPlan(ctx: PluginContext, registration: RegistrationPlan, options: {
  readonly prompt: string;
  readonly defaultOnlyWhenUnique?: true;
  readonly outcomes: readonly InformationOutcome[];
  readonly messages: readonly GameInformation[];
  readonly actual?: GameInformation;
  readonly consideredSeats?: number[];
  readonly referenceDetails?: Record<string, unknown>;
}): Promise<GameInformation> {
  const accurate = accurateInformation(ctx);
  const proposed = !accurate ? previewBrew(ctx, options.messages) : undefined;
  // Unlike Vortox, there is no published precedence here. Only combine the
  // effects for readings that can satisfy both constraints at the same time.
  const conflicts = (outcome: InformationOutcome) => !!proposed && mischief(ctx) && !outcome.arbitrary
    && (outcome.truthful ?? [outcome.reference]).some(value => informationEqual(value, proposed));
  const brew = proposed && options.outcomes.some(outcome => !conflicts(outcome)) ? proposed : undefined;
  const mandatory = !brew && forcedFalseInformation(ctx);
  const malady = !brew && impaired(ctx);
  const override = informationOverride(ctx);
  const optional = !brew && !mandatory && !malady && !accurate && !override
    ? await offerMisinformation(ctx, () => options.outcomes.some(outcome => !outcome.arbitrary
      && (outcome.messages ?? options.messages).some(message =>
        !(outcome.truthful ?? [outcome.reference]).some(truth => informationEqual(truth, message)))))
    : undefined;
  const forced = mandatory || !!optional;
  const forcedReason = optional?.reason ?? (mischief(ctx) ? 'xionghaizi' : 'vortox');
  const unrestricted = !accurate && !forced && (malady || !!override);
  const hasRuling = registration.queries.some(query => query.candidates.length > 1);
  const variants = new Map<string, { id: string; choices: readonly RegistrationPlanChoice[]; changes: InformationPlanForm['registrationVariants'][number]['changes'] }>();
  const rows: { message: GameInformation; variants: string[] }[] = [];
  const exemptVariants = new Set<string>();
  const unchanged = (outcome: InformationOutcome) => outcome.choices.every(choice =>
    identityKey(registration.queries.find(q => q.id === choice.queryId)!.actual) === identityKey(choice.identity));
  const direct = accurate && options.outcomes.some(unchanged);
  for (const outcome of options.outcomes) {
    if (direct && !unchanged(outcome) || optional && outcome.arbitrary) continue;
    if (brew && conflicts(outcome)) continue;
    const truthful = outcome.truthful ?? [outcome.reference];
    const domain = outcome.messages ?? options.messages;
    const messages = brew ? [brew] : forced && !outcome.arbitrary ? domain.filter(message => !truthful.some(truth => informationEqual(message, truth)))
      : unrestricted || outcome.arbitrary ? domain
      : outcome.messages ? truthful.filter(truth => domain.some(message => informationEqual(message, truth))) : truthful;
    const key = choiceKey(outcome.choices);
    let variant = variants.get(key);
    if (!variant) {
      const changes = outcome.choices.flatMap(choice => {
        const query = registration.queries.find(query => query.id === choice.queryId)!;
        return identityKey(query.actual) === identityKey(choice.identity) ? [] : [{ queryId: query.id, ...(query.purpose ? { purpose: query.purpose } : {}), targetSeat: query.targetSeat, reading: query.reading,
          role: choice.identity.role, team: choice.identity.team, alignment: choice.identity.alignment }];
      });
      variant = { id: `${registration.id}:v${variants.size}`, choices: outcome.choices, changes }; variants.set(key, variant);
    }
    if (outcome.arbitrary || (unrestricted && domain.every(value => truthful.some(message => informationEqual(value, message))))) {
      exemptVariants.add(variant.id);
    }
    for (const message of messages) {
      let row = rows.find(row => informationEqual(row.message, message));
      if (!row) { row = { message, variants: [] }; rows.push(row); }
      if (!row.variants.includes(variant.id)) row.variants.push(variant.id);
    }
  }
  if (!rows.length) throw new Error('本次信息没有合法告知结果');
  const byId = new Map([...variants.values()].map(variant => [variant.id, variant]));
  const rank = (a: string, b: string) => byId.get(a)!.changes.length - byId.get(b)!.changes.length
    || choiceKey(byId.get(a)!.choices).localeCompare(choiceKey(byId.get(b)!.choices));
  const id = `${registration.id}:information`;
  const planOptions: InformationOption[] = rows.map((row, index) => ({ id: `${id}:o${index}`, message: row.message,
    registrationVariantIds: hasRuling ? [...row.variants].sort(rank) : [] }));
  const defaultVariantByOption = Object.fromEntries(planOptions.flatMap(option => option.registrationVariantIds[0] ? [[option.id, option.registrationVariantIds[0]]] : []));
  // History retains the delivered message, not the option ID. Only mark messages
  // that were unavailable under the same policy without registration changes.
  // A single example in "actual" is not the full truth set for e.g. Steward.
  const unmodified = options.outcomes[0]?.unmodified;
  const registrationResults = unrestricted || unmodified?.arbitrary ? [] : rows.filter(row => {
    if (row.variants.some(id => !byId.get(id)!.changes.length)) return false;
    if (!unmodified) return true;
    const trueWithoutChanges = unmodified.truthful.some(message => informationEqual(message, row.message));
    return forced ? trueWithoutChanges : !trueWithoutChanges;
  }).map(row => row.message);
  // Keep the evidence tied to the exact reading, including non-default answers on replay.
  const registrationFactors = rows.flatMap(row => {
    if (!registrationResults.includes(row.message)) return [];
    return row.variants.flatMap(id => {
      const variant = byId.get(id)!;
      if (variant.changes.length < 2) return [];
      const revert = options.outcomes.find(candidate => candidate.choices === variant.choices)?.withoutChange;
      if (!revert) return [];
      const seats = variant.changes.filter(change => {
        const reverted = revert(change.queryId!);
        const trueWithout = reverted.truthful.some(value => informationEqual(value, row.message));
        return !reverted.arbitrary && (forced ? trueWithout : !trueWithout);
      }).map(change => change.targetSeat);
      return seats.length < variant.changes.length ? [{ message: row.message, changes: variant.changes, seats }] : [];
    });
  });
  const defaultOptionId = planOptions.length === 1 ? planOptions[0]!.id : undefined;
  const plan: InformationPlan = { id, revision: registration.revision, actionId: ctx.action.id!, options: planOptions, defaultVariantByOption,
    ...(defaultOptionId ? { defaultOptionId } : {}) };
  const form: InformationPlanForm = { type: 'informationPlan', plan,
    registrationVariants: hasRuling || registrationResults.length ? [...variants.values()].map(({ id, changes }) => ({ id, changes })) : [] };
  const schema = { parse(value: unknown): InformationPlanAnswer {
    resolveInformationPlanAnswer(plan, value);
    const answer = value as InformationPlanAnswer;
    return { planId: answer.planId, revision: answer.revision, optionId: answer.optionId,
      ...(answer.registrationVariantId === undefined ? {} : { registrationVariantId: answer.registrationVariantId }) };
  } };
  const constrained = (forced || malady) && rows.some(row => row.variants.some(id => !exemptVariants.has(id)));
  const reason = brew ? 'niangjiushi' : !constrained ? 'information' : forced ? forcedReason : malady ? 'malady' : 'information';
  const impairment = impairmentCause(ctx);
  const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: options.prompt, form, schema,
    reference: { reason, ...override, ...accurateReference(accurate), ...(options.actual ? { truth: options.actual } : {}),
      ...(proposed && !brew ? { conflictingBrew: proposed } : {}),
      ...(reason === 'malady' && impairment ? { impairment } : {}),
      ...(constrained && exemptVariants.size ? { exemptVariants: form.registrationVariants.filter(variant => exemptVariants.has(variant.id)) } : {}),
      ...(registrationResults.length ? { registrationResults } : {}),
      ...(registrationFactors.length ? { registrationFactors } : {}), ...(options.referenceDetails ?? {}) } });
  const selected = resolveInformationPlanAnswer(plan, answer);
  const row = rows[planOptions.findIndex(option => option.id === selected.id)]!;
  const variant = byId.get(answer.registrationVariantId ?? defaultVariantByOption[selected.id] ?? row.variants[0]!)!;
  await ctx.registration.commit(registration, variant.choices);
  await ctx.inform(selected.message);
  await optional?.commit();
  await consumeBrew(ctx);
  const outcome = options.outcomes.find(outcome => choiceKey(outcome.choices) === choiceKey(variant.choices))!;
  const reference = (outcome.truthful ?? [outcome.reference]).find(message => informationEqual(message, selected.message)) ?? outcome.reference;
  const falseRequired = forced && !outcome.arbitrary;
  ctx.action.resolve({ outcome: falseRequired || malady || (brew && !informationEqual(reference,selected.message)) ? 'ineffective' : 'effective', ...(outcome.referenceKnown === false ? {} : { referenceMessage: reference }),
    ...(brew ? { reason: 'niangjiushi' } : falseRequired ? { reason: forcedReason } : malady ? { reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' } : {}),
    ...(options.consideredSeats ? { consideredSeats: options.consideredSeats } : {}) });
  return selected.message;
}
