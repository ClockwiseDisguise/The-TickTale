import { z } from 'zod';
import { chatParticipantSchema } from './chat.js';
import { gameInformationSchema, grimoireEntryAllowed, journalEntrySchema, MAX_JOURNAL_ENTRY_BYTES, STORYTELLER_SEAT, validPlayerCountRange } from '@ticktale/core';
import { nominationRecordSchema, nominationSeats, nomineeSchema, publicClaimCommandSchema, voteVisibilitySchema } from './game-shared.js';
import { accountProfileSchema } from './account.js';
import { roomViewSchema, seatSchema } from './room.js';
import { setupSchema, configurationSchema, startConfigurationSchema } from './preparation.js';
import { identifierSchema, roomCodeSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { actionCardSchema, actionPresentationRefSchema, phaseCompletionSchema, choicePresentationSchema } from './action-cards.js';

export const roleSchema = z.strictObject({
  id: identifierSchema, name: z.string().min(1).max(40), enabled: z.boolean(),
  team: z.enum(['townsfolk', 'outsider', 'minion', 'demon']), icon: identifierSchema,
});
export const pairChoiceSchema = z.strictObject({ first: seatSchema, second: seatSchema, roles: z.array(identifierSchema).max(200) });
const informationBase = {
  type: z.literal('information'), editable: z.boolean(), targets: z.array(seatSchema).max(20),
  value: z.object({ type: z.string().min(1).max(80) }).catchall(z.json()),
};
export const informationFormSchema = z.discriminatedUnion('shape', [
  z.strictObject({ ...informationBase, shape: z.literal('number'), field: z.literal('count'), min: z.number().int().nonnegative(), max: z.number().int().nonnegative() }),
  z.strictObject({ ...informationBase, shape: z.literal('boolean'), field: z.literal('yes') }),
  z.strictObject({ ...informationBase, shape: z.literal('role'), field: z.literal('role'), roles: z.array(identifierSchema).max(200) }),
  z.strictObject({ ...informationBase, shape: z.literal('choice'), choices: z.array(gameInformationSchema).min(1).max(2000) }),
  z.strictObject({ ...informationBase, shape: z.literal('none') }),
]);
export const dreamerInformationFormSchema = z.strictObject({
  type: z.literal('dreamerInformation'), targetSeat: seatSchema,
  goodRoles: z.array(identifierSchema).min(1).max(200), evilRoles: z.array(identifierSchema).min(1).max(200),
  pairs: z.array(z.strictObject({ goodRole: identifierSchema, evilRole: identifierSchema })).min(1).max(10000),
}).refine(form => form.pairs.every(pair => form.goodRoles.includes(pair.goodRole) && form.evilRoles.includes(pair.evilRole)), 'invalid Dreamer role pair');
export const savantInformationFormSchema = z.strictObject({ type: z.literal('savantInformation'), truthPolicy: z.enum(['oneTrue', 'bothFalse', 'unrestricted']) });
export const artistInformationFormSchema = z.strictObject({ type: z.literal('artistInformation'), question: z.string().min(1).max(4096), answers: z.array(z.enum(['yes', 'no', 'unknown'])).min(1).max(3) });
export const madnessFormSchema = z.strictObject({ type: z.literal('madness'), player: z.strictObject({ seat: seatSchema, alive: z.boolean() }), role: identifierSchema.optional(), evidence: z.string().max(4096), immediate: z.literal(true).optional() });
export const booleanRulingFormSchema = z.strictObject({ type: z.literal('booleanRuling'), yesLabel: z.string().min(1).max(100), noLabel: z.string().min(1).max(100) });
export const textInputSchema = z.strictObject({
  label: z.string().min(1).max(100), submitLabel: z.string().min(1).max(100),
  maxLength: z.number().int().min(1).max(1000), multiline: z.boolean(),
});
export const subjectiveInformationFormSchema = z.strictObject({ type: z.literal('subjectiveInformation'), references: z.array(gameInformationSchema).min(1).max(2000), messages: z.array(gameInformationSchema).min(1).max(2000).optional(), policy: z.enum(['truthful', 'unrestricted', 'false']), defaultReference: gameInformationSchema.optional() });
export const fishermanFormSchema = z.strictObject({ type: z.literal('fishermanAdvice'), alignment: z.enum(['good', 'evil']), truthPolicy: z.enum(['helpful', 'unhelpful', 'unrestricted']), maxLength: z.literal(4096) });
export const roleListInformationFormSchema = z.strictObject({
  type: z.literal('roleListInformation'), allowedRoleIds: z.array(identifierSchema).max(200),
  minCount: z.number().int().min(0).max(100), maxCount: z.number().int().min(0).max(100),
  value: z.strictObject({ type: z.enum(['outsiderRoles', 'fangshiRoles']), roles: z.array(identifierSchema).max(200) }),
}).refine(form => form.minCount <= form.maxCount && form.maxCount <= form.allowedRoleIds.length
  && new Set(form.allowedRoleIds).size === form.allowedRoleIds.length
  && new Set(form.value.roles).size === form.value.roles.length
  && form.value.roles.length >= form.minCount && form.value.roles.length <= form.maxCount
  && form.value.roles.every(role => form.allowedRoleIds.includes(role)), 'invalid role list information bounds or default');
const informationPlanId = z.string().min(1).max(4096);
const registrationPurposeSchema = z.enum(['demonKillerInformation','demonAmongTwo','slayerShot','firstNightInformation',
  'evilPairCount','evilNeighborCount','nominationTrigger','executedRole','selectedRole','balloonistPrevious','balloonistCandidate','teamGuess']);
export const informationPlanAnswerSchema = z.strictObject({ planId:informationPlanId,revision:z.number().int().nonnegative().safe(),optionId:informationPlanId,registrationVariantId:informationPlanId.optional() });
export const informationPlanFilterFormSchema = z.strictObject({
  type:z.literal('informationPlanFilter'),planId:informationPlanId,revision:z.number().int().nonnegative().safe(),queryId:informationPlanId,
  targetSeat:seatSchema,reading:z.enum(['role','team','alignment']),
  candidates:z.array(z.strictObject({seat:seatSchema,role:identifierSchema,team:z.enum(['townsfolk','outsider','minion','demon','traveler','fabled']),alignment:z.enum(['good','evil'])})).min(1).max(2000),
}).refine(form=>form.candidates.every(candidate=>candidate.seat===form.targetSeat),'inconsistent registration filter target');
export const informationPlanFormSchema = z.strictObject({
  type:z.literal('informationPlan'),
  plan:z.strictObject({ id:informationPlanId,revision:z.number().int().nonnegative().safe(),actionId:informationPlanId,
    options:z.array(z.strictObject({id:informationPlanId,message:gameInformationSchema,registrationVariantIds:z.array(informationPlanId).max(2000)})).min(1).max(20000),
    defaultOptionId:informationPlanId.optional(),defaultVariantByOption:z.record(informationPlanId,informationPlanId),
  }),
  registrationVariants:z.array(z.strictObject({id:informationPlanId,changes:z.array(z.strictObject({queryId:informationPlanId.optional(),purpose:registrationPurposeSchema.optional(),targetSeat:seatSchema,reading:z.enum(['role','team','alignment']),role:identifierSchema,team:z.enum(['townsfolk','outsider','minion','demon','traveler','fabled']),alignment:z.enum(['good','evil'])})).max(40)})).max(2000),
}).superRefine((form,ctx)=>{
  const options=new Map(form.plan.options.map(option=>[option.id,option]));
  const variants=new Set(form.registrationVariants.map(variant=>variant.id));
  if(options.size!==form.plan.options.length || variants.size!==form.registrationVariants.length
    || (form.plan.defaultOptionId!==undefined&&!options.has(form.plan.defaultOptionId))
    || form.plan.options.some(option=>option.registrationVariantIds.some(id=>!variants.has(id)))
    || Object.entries(form.plan.defaultVariantByOption).some(([id,variant])=>!options.get(id)?.registrationVariantIds.includes(variant))) {
    ctx.addIssue({code:'custom',message:'invalid information plan references'});
  }
});
export const grimoirePlayerSchema = z.strictObject({
  seat: seatSchema, role: identifierSchema.nullable(), alignment: z.enum(['good', 'evil']).nullable(), alive: z.boolean(),
  drunk: z.boolean(), poisoned: z.boolean(), perceivedRole: identifierSchema.nullable(), deadVoteAvailable: z.boolean(),
});
export const grimoireFormSchema = z.strictObject({ type: z.literal('grimoire'), editable: z.boolean(), canShowBluffs: z.literal(true).optional(),
  players: z.array(grimoirePlayerSchema).max(20), roles: z.array(identifierSchema).max(200), perceivedRoles: z.array(identifierSchema).max(200), perceptionRoles: z.record(identifierSchema, z.array(identifierSchema).max(200)).optional() })
  .refine(form => form.players.every(player => player.role !== null && player.alignment !== null && (form.perceptionRoles?.[player.role]
    ? player.perceivedRole !== null && form.perceptionRoles[player.role]!.includes(player.perceivedRole)
    : player.perceivedRole === null)), 'invalid grimoire perception');
const grimoireRecordSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pair'), sourceSeat: seatSchema, targets: z.tuple([seatSchema, seatSchema]) }),
  z.strictObject({ kind: z.enum(['redHerring', 'protection', 'master']), sourceSeat: seatSchema, targetSeat: seatSchema }),
  z.strictObject({ kind: z.literal('bluffs'), sourceSeat: seatSchema, roles: z.array(identifierSchema).min(1).max(3) }),
]);
export const grimoireSchema = z.strictObject({ state: z.enum(['awaiting', 'ready', 'viewing']), actorSeat: seatSchema,
  id: identifierSchema.optional(), deadline: timestampSchema.optional(), players: z.array(grimoirePlayerSchema).max(20).optional(),
  records: z.array(grimoireRecordSchema).max(100).optional(),
  timeline: z.array(journalEntrySchema).optional(),
}).superRefine((view, ctx) => {
  if ((view.state === 'awaiting' ? view.id !== undefined : view.id === undefined) || (view.players !== undefined && view.state !== 'viewing'))
    ctx.addIssue({ code: 'custom', message: 'invalid grimoire capability state' });
  if (view.timeline || view.records) {
    const visible = new Set(view.players?.filter(row => row.role !== null).map(row => row.seat));
    if (!view.players || view.timeline?.some(entry => !grimoireEntryAllowed(entry, visible)) || view.records?.some(row => !visible.has(row.sourceSeat) || (row.kind === 'pair'
      ? row.targets.some(target => !visible.has(target)) : row.kind !== 'bluffs' && !visible.has(row.targetSeat)))) {
      ctx.addIssue({ code: 'custom', message: 'invalid grimoire record visibility' });
    }
  }
});
const registrationOptionSchema = z.strictObject({ role: identifierSchema.optional(), team: z.enum(['townsfolk', 'outsider', 'minion', 'demon', 'traveler', 'fabled']).optional(), alignment: z.enum(['good', 'evil']).optional() });
export const groupChoiceViewSchema = z.strictObject({
  id: z.string().min(1).max(200), mode: z.enum(['parallel', 'sequential']), visibility: z.enum(['sealed', 'public']),
  startedAt: timestampSchema, deadlineAt: timestampSchema.optional(), mutableUntilDeadline: z.boolean().optional(), shareDrafts: z.boolean().optional(),
  ownDraft: z.json().optional(), drafts: z.array(z.strictObject({ seat: z.number().int().min(0).max(20), value: z.json() })).max(21).optional(),
});
export const decisionSchema = z.strictObject({
  ...choicePresentationSchema.shape,
  id: z.string().min(1).max(200), kind: z.enum(['storyteller', 'choose', 'vote']),
  type: z.enum(['chooseOption', 'choosePlayer', 'chooseRole', 'chooseAlignment', 'pairInformation', 'bluffs', 'recognition', 'information', 'confirmation', 'grimoire', 'registerPlayer', 'freeform', 'textInput', 'dreamerInformation', 'savantInformation', 'artistInformation', 'madness', 'booleanRuling', 'subjectiveInformation', 'fishermanAdvice', 'roleListInformation', 'informationPlan', 'informationPlanFilter', 'abilitySet']),
  prompt: z.string().max(8000), ownerSeat: z.number().int().min(0).max(20).optional(), canAnswer: z.boolean(),
  group: groupChoiceViewSchema.optional(),
  options: z.array(z.strictObject({ id: z.string().min(1).max(200), label: z.string().min(1).max(2000) })).max(200).optional(),
  actorSeat: seatSchema.optional(), roleId: identifierSchema.optional(),
  presentation: actionPresentationRefSchema.optional(),
  deadline: timestampSchema.optional(), delegated: z.boolean().optional(),
  candidates: z.array(seatSchema).max(20), min: z.number().int().min(0).max(20), max: z.number().int().min(0).max(20),
  requiredSeats: z.array(seatSchema).min(1).max(20).optional(),
  roleAssignments: z.array(z.strictObject({ seat: seatSchema, roles: z.array(identifierSchema).max(200) })).max(20).optional(),
  roleSets: z.array(z.strictObject({ roles: z.array(identifierSchema).min(1).max(200), count: z.number().int().min(1).max(20) })).min(1).max(20).optional(),
  atLeastOneOf: z.array(seatSchema).min(1).max(20).optional(),
  fixedRoles: z.array(identifierSchema).min(2).max(20).optional(),
  bluffRecipients: z.array(seatSchema).min(1).max(20).optional(),
  allowedCounts: z.array(z.number().int().min(0).max(20)).max(21).optional(),
  grantedByOther: z.literal(true).optional(),
  reselect: z.literal(true).optional(),
  roles: z.array(identifierSchema).max(200), pairs: z.array(pairChoiceSchema).max(400),
  information: informationFormSchema.optional(),
  dreamerInformation: dreamerInformationFormSchema.optional(),
  savantInformation: savantInformationFormSchema.optional(),
  artistInformation: artistInformationFormSchema.optional(),
  madness: madnessFormSchema.optional(),
  booleanRuling: booleanRulingFormSchema.optional(),
  textInput: textInputSchema.optional(),
  subjectiveInformation: subjectiveInformationFormSchema.optional(), fishermanAdvice: fishermanFormSchema.optional(),
  roleListInformation: roleListInformationFormSchema.optional(),
  abilitySet: z.strictObject({
    type: z.literal('abilitySet'), allowedRoleIds: z.array(identifierSchema).max(200), selected: z.array(identifierSchema).max(200),
  }).optional(),
  informationPlan: informationPlanFormSchema.optional(),
  informationPlanFilter: informationPlanFilterFormSchema.optional(),
  grimoire: grimoireFormSchema.optional(),
  registration: z.strictObject({ player: seatSchema, abilityRole: identifierSchema.optional(), comparedRole: identifierSchema.optional(), allowed: z.array(registrationOptionSchema).max(50) }).optional(),
  allowNone: z.boolean(), noneType: z.string().max(40).optional(), reference: z.json().optional(),
}).refine(decision => validPlayerCountRange(decision) && (decision.allowedCounts === undefined || decision.type === 'choosePlayer')
  && (decision.kind === 'storyteller' ? decision.ownerSeat === undefined : decision.ownerSeat !== undefined), 'inconsistent decision owner or bounds').superRefine((decision, ctx) => {
  const required = decision.requiredSeats;
  const assignments = decision.roleAssignments;
  if (decision.roleSets && (decision.kind !== 'choose' || decision.type !== 'chooseRole'
    || decision.roleSets.some(set => new Set(set.roles).size < set.count || set.roles.some(id => !decision.roles.includes(id)))))
    ctx.addIssue({ code: 'custom', path: ['roleSets'], message: 'invalid role sets' });
  if (decision.fixedRoles && (decision.kind !== 'storyteller' || decision.type !== 'choosePlayer'
    || decision.min !== decision.max || decision.candidates.length !== decision.max + 1
    || decision.fixedRoles.length !== decision.candidates.length || new Set(decision.fixedRoles).size !== decision.fixedRoles.length))
    ctx.addIssue({ code: 'custom', path: ['fixedRoles'], message: 'invalid fixed roles' });
  if (decision.atLeastOneOf && (decision.kind !== 'storyteller' || decision.type !== 'choosePlayer'
    || decision.atLeastOneOf.some(seat => !decision.candidates.includes(seat))))
    ctx.addIssue({ code: 'custom', path: ['atLeastOneOf'], message: 'invalid seat constraint' });
  if (decision.bluffRecipients && (decision.kind !== 'storyteller' || decision.type !== 'bluffs'
    || new Set(decision.bluffRecipients).size !== decision.bluffRecipients.length))
    ctx.addIssue({ code: 'custom', path: ['bluffRecipients'], message: 'invalid bluff recipients' });
  if (assignments && (decision.kind !== 'choose' || decision.type !== 'choosePlayer' || decision.choiceOperation !== 'assign'
    || decision.min !== decision.max || !decision.min || assignments.length !== decision.candidates.length
    || new Set(assignments.map(row => row.seat)).size !== assignments.length
    || assignments.some(row => !decision.candidates.includes(row.seat) || row.roles.some(role => !decision.roles.includes(role))))) {
    ctx.addIssue({ code: 'custom', path: ['roleAssignments'], message: 'inconsistent role assignments' });
  }
  if (required && (decision.kind !== 'choose' || decision.type !== 'choosePlayer' || !decision.ownerSeat
    || new Set(required).size !== required.length || required.some(seat => !decision.candidates.includes(seat))
    || required.length > decision.min || decision.min > new Set(decision.candidates).size)) {
    ctx.addIssue({ code: 'custom', path: ['requiredSeats'], message: 'inconsistent required player seats' });
  }
  if ((decision.type === 'chooseOption') !== (decision.options !== undefined) || (decision.group !== undefined && decision.kind !== 'choose')
    || (decision.kind === 'choose' && decision.allowNone && decision.type !== 'chooseRole')
    || ((decision.choiceOperation !== undefined || decision.choiceIndex !== undefined || decision.choiceTotal !== undefined)
      && (decision.kind !== 'choose' || !['choosePlayer', 'chooseRole'].includes(decision.type)))
    || (decision.choiceContext !== undefined && (decision.kind !== 'choose'
      || !['choosePlayer', 'chooseRole'].includes(decision.type) && !(decision.type === 'chooseOption' && decision.group)))
    || (decision.choiceIndex !== undefined && decision.choiceTotal !== undefined && decision.choiceIndex > decision.choiceTotal)
    || (decision.grantedByOther && (decision.kind !== 'choose' || !['choosePlayer', 'chooseRole'].includes(decision.type)))
    || (decision.type === 'information') !== !!decision.information || (decision.type === 'registerPlayer') !== !!decision.registration || (decision.type === 'grimoire') !== !!decision.grimoire
    || (decision.type === 'dreamerInformation') !== !!decision.dreamerInformation || (decision.type === 'savantInformation') !== !!decision.savantInformation
    || (decision.type === 'artistInformation') !== !!decision.artistInformation || (decision.type === 'madness') !== !!decision.madness
    || (decision.type === 'booleanRuling') !== !!decision.booleanRuling
    || (decision.type === 'textInput') !== !!decision.textInput
    || (decision.textInput && decision.kind !== 'storyteller')
    || (decision.type === 'subjectiveInformation') !== !!decision.subjectiveInformation
    || (decision.type === 'fishermanAdvice') !== !!decision.fishermanAdvice
    || (decision.type === 'roleListInformation') !== !!decision.roleListInformation
    || (decision.type === 'informationPlan') !== !!decision.informationPlan
    || (decision.type === 'informationPlanFilter') !== !!decision.informationPlanFilter
    || (decision.kind !== 'storyteller' && (decision.subjectiveInformation || decision.fishermanAdvice || decision.roleListInformation || decision.informationPlan || decision.informationPlanFilter))
    || (decision.kind !== 'storyteller' && (decision.reference !== undefined || decision.information || decision.grimoire || decision.registration || decision.dreamerInformation || decision.savantInformation || decision.artistInformation || decision.madness || decision.booleanRuling || decision.type === 'confirmation'))
    || (decision.information?.shape === 'number' && decision.information.min > decision.information.max)) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent typed storyteller form' });
  }
});
export const playerSchema = z.strictObject({
  seat: seatSchema, alive: z.boolean(), role: identifierSchema.optional(),
  alignment: z.enum(['good', 'evil']).optional(), drunk: z.boolean().optional(), poisoned: z.boolean().optional(),
  deadVoteAvailable: z.boolean().optional(),
});
export const JOURNAL_PAGE_SIZE = 500;
export const JOURNAL_PAGE_BYTES = MAX_JOURNAL_ENTRY_BYTES * 4;
export const journalEpochSchema = z.string().min(1).max(200);
export const journalPageSchema = z.strictObject({
  entries: z.array(journalEntrySchema).max(JOURNAL_PAGE_SIZE),
  head: z.number().int().nonnegative(), epoch: journalEpochSchema, hasMore: z.boolean(),
}).refine(page => page.head >= page.entries.length, 'journal page exceeds its head')
  .refine(page => new Set(page.entries.map(entry => entry.id)).size === page.entries.length
    && new Set(page.entries.map(entry => entry.seq)).size === page.entries.length, 'duplicate journal entry or sequence')
  .refine(page => new TextEncoder().encode(JSON.stringify(page)).byteLength <= JOURNAL_PAGE_BYTES, 'journal page exceeds byte budget');
const nonnegativeCount = z.number().int().nonnegative().safe();
const publicDayPolicySchema = z.strictObject({
  allowWhileDead: z.boolean(), consumeDeadVote: z.boolean(), maxNominationsPerGame: nonnegativeCount.optional(),
  maxNominationsPerDay: nonnegativeCount, maxVotesPerNomination: nonnegativeCount,
});
export const votingSchema = z.strictObject({
  visibility: voteVisibilitySchema.optional(),
  threshold: z.number().int().nonnegative().optional(),
  id: z.string().max(200), ...nominationSeats,
  order: z.array(seatSchema).max(20), cursor: z.number().int().min(0).max(20), deadline: timestampSchema,
  writePaused: z.literal(true).optional(),
  ballots: z.array(z.strictObject({ seat: seatSchema, raised: z.boolean(), votes: nonnegativeCount.optional(), useDeadVote: z.boolean().optional(), counted: z.boolean().optional() })).max(20),
}).refine(vote => vote.cursor <= vote.order.length
  && new Set(vote.order).size === vote.order.length
  && new Set(vote.ballots.map(ballot => ballot.seat)).size === vote.ballots.length
  && vote.ballots.every(ballot => vote.order.includes(ballot.seat)), 'inconsistent voting snapshot');
export const roleActionSchema = z.strictObject({
  id: z.string().max(200), night: z.number().int().positive(), actorSeat: z.union([seatSchema, z.literal(0)]), roleId: identifierSchema,
  state: z.enum(['queued', 'running', 'completed', 'skipped', 'choosing', 'submitted', 'received']),
  targets: z.array(seatSchema).max(20), roleTargets: z.array(identifierSchema).max(200), results: z.array(z.json()).optional(),
  setup: z.strictObject({ kind: z.enum(['minionRecognition', 'demonRecognition', 'demonBluffs']), recipientSeats: z.array(seatSchema).max(20) }).optional(),
});
const declarationSchema = z.strictObject({ actor: seatSchema, ability: identifierSchema, target: seatSchema, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) });
const declarationReviewSchema = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), actor: seatSchema, day: z.number().int().positive(), claim: publicClaimCommandSchema });
const declarationReviewResultSchema = declarationReviewSchema.omit({ claim: true }).extend({ allowed: z.boolean() });
const declarationPresentationBase = { id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), actor: seatSchema, claim: publicClaimCommandSchema, startedAt: timestampSchema, revealAt: timestampSchema };
export const declarationPresentationSchema = z.discriminatedUnion('stage', [
  z.strictObject({ ...declarationPresentationBase, stage:z.literal('revealing') }),
  z.strictObject({ ...declarationPresentationBase, stage:z.literal('revealed'), resultText:z.string().max(4096) }),
]).refine(value=>value.revealAt===value.startedAt+2250
  || (value.stage==='revealed' && value.revealAt===value.startedAt),'invalid declaration publication time');
const declarationRegisteredIdentitySchema = z.strictObject({seat:seatSchema,role:identifierSchema,
  team:z.enum(['townsfolk','outsider','minion','demon','traveler','fabled']),alignment:z.enum(['good','evil'])});
const declarationRegistrationPurposeSchema = registrationPurposeSchema;
export const declarationRegistrationPlanSchema = z.strictObject({id:informationPlanId,revision:z.number().int().positive().safe(),authorityRevision:informationPlanId,
  queries:z.array(z.strictObject({id:informationPlanId,targetSeat:seatSchema,reading:z.enum(['role','team','alignment']),purpose:declarationRegistrationPurposeSchema.optional(),
    actual:declarationRegisteredIdentitySchema,candidates:z.array(declarationRegisteredIdentitySchema).min(1).max(2000),
    scope:z.strictObject({queryId:informationPlanId,authorityRevision:informationPlanId,actionId:informationPlanId,actionKey:informationPlanId.optional(),
      askerSeat:seatSchema.nullable(),abilityRole:identifierSchema.optional(),abilityInstanceId:informationPlanId.optional(),abilityMode:z.enum(['actual','simulated']).optional(),
      targetSeat:seatSchema,reading:z.enum(['role','team','alignment']),purpose:declarationRegistrationPurposeSchema.optional(),eventRecordId:informationPlanId.optional()})})).min(1).max(20),
});
export const declarationRegistrationAnswerSchema = z.strictObject({planId:informationPlanId,revision:z.number().int().positive().safe(),authorityRevision:informationPlanId,
  choices:z.array(z.strictObject({queryId:informationPlanId,identity:declarationRegisteredIdentitySchema})).min(1).max(20)});
export const declarationReviewDetailsSchema = z.strictObject({ id:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),actor:seatSchema,day:z.number().int().positive(),
  stage:z.enum(['preparing','review','settling']), ability:identifierSchema.optional(), actualRole:identifierSchema,alive:z.boolean(),drunk:z.boolean(),poisoned:z.boolean(),eligible:z.boolean().optional(),
  remaining:z.number().int().nonnegative().safe().optional(),registrationPlan:declarationRegistrationPlanSchema.optional(),
  reviewEffect:z.string().min(1).max(500).optional() });
export const dayAbilitySchema = z.strictObject({ role:identifierSchema, guessRole:identifierSchema.optional(), epoch:z.string().min(1).max(4096), remaining:z.number().int().nonnegative().safe(), firstDay:z.number().int().nonnegative().optional(), usedToday:z.boolean().optional(), publiclyDead:z.boolean().optional() });
const madnessTarget = { sourceSeat: z.number().int().min(0).max(20), target: seatSchema };
export const gameSchema = z.strictObject({
  madnessTasks: z.array(z.union([
    z.strictObject({ ...madnessTarget, role: identifierSchema }),
    z.strictObject({ ...madnessTarget, accused: seatSchema }),
  ])).optional(),
  immediateMadness: z.strictObject({
    role: identifierSchema, seat: z.number().int().min(0).max(20), queued: z.boolean(), windowMs: z.number().int().positive(),
    statements: z.array(z.strictObject({ seat: seatSchema, seq: z.number().int().positive(), body: visibleTextSchema(300), expiresAt: timestampSchema })).max(20),
  }).optional(),
  actionCards: z.array(actionCardSchema).max(2000).optional(),
  phaseCompletions: z.array(phaseCompletionSchema).max(20).optional(),
  confirmRoutineActions: z.boolean().optional(),
  declarationPresentation: declarationPresentationSchema.optional(),
  declarationReviewDetails: declarationReviewDetailsSchema.optional(),
  interactionRules:z.strictObject({version:z.string().min(1).max(256),rules:z.array(z.strictObject({
    id:z.string().min(1).max(256),participants:z.array(identifierSchema).length(2),revision:z.string().min(1).max(256),
    source:z.strictObject({url:z.string().url().max(4096),checkedAt:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}),
    publicText:visibleTextSchema(4096),support:z.enum(['automatic','assisted','unsupported']),
  })).max(1000)}).optional(),
  evilChat: z.strictObject({ members: z.array(chatParticipantSchema).max(20) }).optional(),
  manualProgression: z.literal(true).optional(),
  nightObservers: z.array(seatSchema).max(20).optional(),
  pendingDeclarationReview: declarationReviewSchema.optional(),
  declarationReviewResult: declarationReviewResultSchema.optional(),
  pendingDeclaration: declarationSchema.optional(),
  declarationResult: declarationSchema.extend({ text: z.string().max(100) }).optional(),
  executedToday: z.boolean().optional(), dayPreview: z.array(z.string().max(500)).optional(),
  dawn: z.strictObject({ day: z.number().int().positive(), deaths: z.array(seatSchema).max(20) }).optional(),
  grimoire: grimoireSchema.optional(),
  grimoireCompleted: z.literal(true).optional(),
  storytellerControl: z.strictObject({
    mode: z.enum(['human', 'automated']), version: z.number().int().nonnegative(),
    available: z.boolean(), status: z.enum(['idle', 'waiting', 'failed']),
  }).optional(),
  id: identifierSchema, lifecycle: z.enum(['starting', 'ready', 'running', 'ended', 'failed']),
  busy: z.boolean(), operation: z.string().max(40).optional(),
  phase: z.enum(['day', 'night']), dayNumber: z.number().int().nonnegative(),
  dayStage: z.enum(['chat', 'nominations', 'accepting', 'debate', 'vote', 'execution', 'complete']).optional(),
  pendingNomination: z.strictObject(nominationSeats).optional(),
  nominationCandidates: z.array(nomineeSchema).max(21).optional(),
  phaseDeadline: timestampSchema.optional(),
  players: z.array(playerSchema).max(20),
  self: z.strictObject({ dayPolicy: publicDayPolicySchema.optional(), nominationCandidates: z.array(nomineeSchema).max(21).optional(), dayAbilities:z.array(dayAbilitySchema).max(100).optional(), usedDeclarationsToday: z.array(z.string().min(1).max(100)).optional(), completedDeclarationIntents: z.array(z.string()).optional(), remaining: z.number().int().nonnegative().safe().optional(), seat: seatSchema, role: identifierSchema.nullable(), alignment: z.enum(['good', 'evil']).nullable() }).optional(),
  butlerVote: z.strictObject({ master: seatSchema.nullable(), unlocked: z.boolean() }).optional(),
  actions: z.array(roleActionSchema).default([]),
  groupChoices: z.array(groupChoiceViewSchema).max(100).optional(),
  journalHead: z.number().int().nonnegative(), journalEpoch: journalEpochSchema, decisions: z.array(decisionSchema).max(30), voting: votingSchema.nullable(),
  nominations: z.array(nominationRecordSchema).max(21), tallyConcealed: z.literal(true).optional(),
  pendingExecution: nomineeSchema.nullable(), executionResolved: z.boolean(),
  verdict: z.strictObject({ winner: z.enum(['good', 'evil']), reason: visibleTextSchema(128), playerVerdicts: z.record(z.string().regex(/^[1-9][0-9]*$/), z.enum(['win', 'lose'])).optional() }).nullable(),
  error: z.string().max(500).optional(),
}).superRefine((game, ctx) => {
  const seats = new Set(game.players.map(player => player.seat));
  const isTarget = (seat: number) => seat === STORYTELLER_SEAT || seats.has(seat);
  const hasNominationSeats = (nomination: { nominator: number; nominee: number }) => isTarget(nomination.nominator) && isTarget(nomination.nominee)
    && !(nomination.nominator === STORYTELLER_SEAT && nomination.nominee === STORYTELLER_SEAT);
  if (game.voting?.writePaused && (game.phase !== 'day' || game.lifecycle !== 'running'
    || !game.self || game.voting.order.indexOf(game.self.seat) < game.voting.cursor)) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent private ballot availability' });
  }
  if (game.butlerVote && (!game.voting || game.phase !== 'day' || !game.self
    || !game.players.find(player => player.seat === game.self?.seat)?.alive
    || (game.butlerVote.master === null ? game.butlerVote.unlocked : !seats.has(game.butlerVote.master) || game.butlerVote.master === game.self?.seat))) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent private vote policy' });
  }
  if (seats.size !== game.players.length || (game.self && !seats.has(game.self.seat))
    || (game.phase === 'day' && game.dayNumber < 1)
    || (game.lifecycle === 'ended' && game.verdict === null)
    || game.self?.nominationCandidates?.some(seat => !isTarget(seat))
    || game.nominationCandidates?.some(seat => !isTarget(seat))
    // 已结算的提名可能由已离场的旅行者发起，保留历史票数。当前提名和投票仍要求在场。
    || game.nominations.some(({ nominator, nominee }) => !isTarget(nominee)
      || (nominator === STORYTELLER_SEAT && nominee === STORYTELLER_SEAT))
    || (game.pendingNomination && !hasNominationSeats(game.pendingNomination))
    || (game.voting && (!hasNominationSeats(game.voting) || game.voting.order.some(seat => !seats.has(seat))))
    || (game.pendingExecution !== null && !game.nominations.some(nomination => nomination.nominee === game.pendingExecution && nomination.result === 'passed'))) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent game snapshot' });
  }
});
export const snapshotSchema = z.strictObject({
  room: roomViewSchema, setup: setupSchema, configuration: configurationSchema.optional(), roles: z.array(roleSchema).max(200),
  /** AI 人设清单；成员上的 personaId 在此已登记，昵称供准备期选择器展示。 */
  personas: z.array(z.strictObject({ id: identifierSchema, nickname: visibleTextSchema(24) })).max(64),
  game: gameSchema.nullable(), serverTime: timestampSchema,
});
export const gameActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('recordPhraseTrigger'), seat: seatSchema, phraseKey: z.string().min(1).max(1000), channel: z.enum(['public', 'private']), count: z.number().int().positive().max(1000).optional(), intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
  z.strictObject({ type: z.literal('useStorytellerAbility'), seat: seatSchema, abilityId: z.string().min(1).max(1000), targets: z.array(seatSchema).max(20), instanceId: z.string().min(1).max(1000).optional(), intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
  z.strictObject({ type: z.literal('privateVisit'), intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), request: z.strictObject({type:identifierSchema,question:visibleTextSchema(4096).optional()}) }),
  z.strictObject({ type: z.literal('judgeMadness'), intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), target: seatSchema, evidence: visibleTextSchema(4096).or(z.literal('')),
    speech: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('public'), seq: z.number().int().positive().safe() }),
      z.strictObject({ kind: z.literal('witness'), phase: z.enum(['day', 'night']), round: z.number().int().positive().safe(), at: timestampSchema }),
    ]).optional(),
  }),
  z.strictObject({ type: z.literal('enterDay') }),
  z.strictObject({ type: z.literal('endDay') }),
  z.strictObject({ type: z.literal('publicClaim'), claim: publicClaimCommandSchema, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional() }),
  z.strictObject({ type: z.literal('reviewDeclaration'), id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), actor: seatSchema, day: z.number().int().positive(), allow: z.boolean(), statementTruth: z.boolean().optional(), registration:declarationRegistrationAnswerSchema.optional() })
    .refine(command => command.allow || !command.registration, 'rejected declaration cannot carry registration answers'),
  z.strictObject({ type: z.literal('storytellerKill'), target: seatSchema }),
  z.strictObject({ type: z.literal('enterNight') }),
  z.strictObject({ type: z.literal('execute') }),
  z.strictObject({ type: z.literal('nominations') }),
  z.strictObject({ type: z.literal('startVote') }),
  z.strictObject({ type: z.literal('endNominations') }),
  z.strictObject({ type: z.literal('lastCall') }),
  z.strictObject({ type: z.literal('extend') }),
  z.strictObject({ type: z.literal('groupChoiceClock'), groupId: z.string().min(1).max(200), deadlineAt: timestampSchema.optional(), freeze: z.boolean().optional() }),
  z.strictObject({ type: z.literal('nominate'), nominee: nomineeSchema }),
  z.strictObject({ type: z.literal('forceEnd'), winner: z.enum(['good', 'evil']), reason: visibleTextSchema(128) }),
]);
export const requestPayloadSchemas = {
  'grimoire.open': z.strictObject({ roomId: roomCodeSchema, grantId: identifierSchema }),
  'grimoire.close': z.strictObject({ roomId: roomCodeSchema, grantId: identifierSchema }),
  'grimoire.finish': z.strictObject({ roomId: roomCodeSchema, grantId: identifierSchema }),
  'grimoire.wait': z.strictObject({ roomId: roomCodeSchema, grantId: identifierSchema }),
  'storyteller.control': z.strictObject({ roomId: roomCodeSchema, mode: z.enum(['human', 'automated']) }),
  'session.get': z.strictObject({ roomId: roomCodeSchema }),
  'session.journal': z.strictObject({ roomId: roomCodeSchema, afterOffset: z.number().int().nonnegative(), epoch: journalEpochSchema }),
  'game.start': z.strictObject({ roomId: roomCodeSchema, configuration: startConfigurationSchema.optional() }),
  'game.command': z.strictObject({ roomId: roomCodeSchema, command: gameActionSchema }),
  'decision.answer': z.strictObject({ roomId: roomCodeSchema, decisionId: z.string().min(1).max(200), answer: z.json() }),
  'decision.abandon': z.strictObject({ roomId: roomCodeSchema, decisionId: z.string().min(1).max(200) }),
  'vote.set': z.strictObject({ roomId: roomCodeSchema, voteId: z.string().min(1).max(200), votes: nonnegativeCount.optional(),
    raised: z.boolean().optional(), useDeadVote: z.boolean().optional() })
    .refine(ballot => ballot.votes === undefined ? ballot.raised !== undefined && ballot.useDeadVote !== undefined
      : ballot.raised === undefined || ballot.raised === (ballot.votes > 0), 'inconsistent ballot'),
  'vote.advance': z.strictObject({ roomId: roomCodeSchema, voteId: z.string().min(1).max(200) }),
} as const;
export const acceptedSchema = z.strictObject({ accepted: z.literal(true) });
export const authStateSchema = z.strictObject({ profile: accountProfileSchema });
export type RoleDto = z.infer<typeof roleSchema>;
export type DecisionDto = z.infer<typeof decisionSchema>;
export type PlayerDto = z.infer<typeof playerSchema>;
export type JournalPageDto = z.infer<typeof journalPageSchema>;
export type VotingDto = z.infer<typeof votingSchema>;
export type GameDto = z.infer<typeof gameSchema>;
export type SnapshotDto = z.infer<typeof snapshotSchema>;
export type GameActionDto = z.infer<typeof gameActionSchema>;
