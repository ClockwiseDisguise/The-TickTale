import { z } from 'zod';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import { choicePresentationSchema } from '../action/presentation.js';
import { amnesiacMessages } from './amnesiac.js';
import { travelerRecognition } from '../table/records.js';
import { disclosedJournal } from './private-abilities.js';
export { disclosedJournal } from './private-abilities.js';
export const MAX_JOURNAL_ENTRY_BYTES = 65_536;
/** 账号对局回放的日志分页；与对局内实时流的页大小相互独立。 */
export const JOURNAL_HISTORY_PAGE_SIZE = 200;
export const JOURNAL_HISTORY_PAGE_BYTES = MAX_JOURNAL_ENTRY_BYTES * 4;
export function journalEntryBytes(entry: JournalEntry): number {
    return new TextEncoder().encode(JSON.stringify(entry)).byteLength;
}
const boundedArray = <T extends z.ZodType>(item: T) => z.array(item).max(1000);
const seat = z.number().int().positive().max(1000);
const nominee = z.union([seat, z.literal(STORYTELLER_SEAT)]);
const role = z.string().max(4096).min(1);
export const actionPresentationSchema = z.strictObject({
    actionId: role, parentActionId: role.optional(), groupId: role, stepIndex: z.number().int().nonnegative().safe(),
});
const ref = z.strictObject({
    seat
});
const choicePresentation = choicePresentationSchema.shape;
const team = z.enum([
    'townsfolk', 'outsider', 'minion', 'demon', 'traveler', 'fabled'
]);
const alignment = z.enum([
    'good', 'evil'
]);
const status = z.strictObject({
    drunk: z.boolean(), poisoned: z.boolean(), alive: z.boolean().optional()
});
const identity = z.strictObject({
    role, team, alignment
});
export const gameInformationSchema = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('tableNotice'), text: z.string().trim().min(1).max(4096) }),
    ...amnesiacMessages(boundedArray(ref), boundedArray(role)),
    z.strictObject({ type: z.literal('nightWake'), seat }),
    z.strictObject({ type: z.literal('abilityState'), active: z.boolean(), permanent:z.literal(true).optional() }),
    z.strictObject({ type: z.literal('abilityChoice'), role, players: boundedArray(ref) }),
    z.strictObject({ type: z.literal('alignment'), alignment }),
    z.strictObject({ type: z.literal('preacherChosen') }),
    z.strictObject({ type: z.literal('permanentCaretaker') }),
    z.strictObject({ type: z.literal('secretWord'), word: z.string().min(1).max(200) }),
    z.strictObject({ type: z.literal('langzhongWord'), word: z.string().min(1).max(64) }),
    z.strictObject({ type: z.literal('secretPhrase'), phrase: z.string().min(1).max(2000) }),
    z.strictObject({ type: z.literal('puzzlemasterDemon'), player: ref }),
    z.strictObject({ type: z.literal('bountyHunterPlayer'), player: ref }),
    z.strictObject({ type: z.literal('villageIdiotAlignment'), player: ref, alignment }),
    z.strictObject({ type: z.literal('madnessAlignment'), player: ref, alignment }),
    z.strictObject({ type: z.literal('kingRole'), role }),
    z.strictObject({ type: z.literal('kingKnown'), player: ref }),
    z.strictObject({ type: z.literal('choirboyDemon'), player: ref }),
    z.strictObject({ type: z.literal('noblePlayers'), players: z.tuple([ref, ref, ref]) }),
    z.strictObject({ type: z.literal('stewardPlayer'), player: ref }),
    z.strictObject({ type: z.literal('knightPlayers'), players: z.tuple([ref, ref]) }),
    z.strictObject({ type: z.literal('shugenjaDirection'), direction: z.enum(['clockwise', 'counterclockwise']) }),
    z.strictObject({ type: z.literal('generalAdvantage'), advantage: z.enum(['good', 'evil', 'neither']) }),
    z.strictObject({ type: z.literal('highPriestessPlayer'), player: ref }),
    z.strictObject({ type: z.literal('nightwatchmanKnown'), player: ref }),
    z.strictObject({ type: z.literal('fishermanAdvice'), advice: z.string().trim().min(1).max(4096) }),
    z.strictObject({ type: z.literal('balloonistPlayer'), player: ref }),
    z.strictObject({ type: z.literal('dreamerRoles'), player: ref, goodRole: role, evilRole: role }),
    z.strictObject({ type: z.literal('abilityMalfunctionCount'), count: z.number().int().nonnegative() }),
    z.strictObject({ type: z.literal('demonVoted'), yes: z.boolean() }),
    z.strictObject({ type: z.literal('minionNominated'), yes: z.boolean() }),
    z.strictObject({ type: z.literal('zhifuDeath'), yes: z.boolean() }),
    z.strictObject({ type: z.literal('qintianjianDirection'), direction: z.enum(['clockwise', 'counterclockwise', 'equal']) }),
    z.strictObject({ type: z.literal('yinyangshiRoles'), roles: z.array(role).length(4) }),
    z.strictObject({ type: z.literal('gudiaoRole'), role }),
    z.strictObject({ type: z.literal('tixingguanRole'), role }),
    z.strictObject({ type: z.literal('yishiAnswer'), role, yes: z.boolean() }),
    z.strictObject({ type: z.literal('heshangTriggered') }),
    z.strictObject({ type: z.literal('chongfeiException'), effect: z.enum(['death', 'poisoned', 'drunk']) }),
    z.strictObject({ type: z.literal('yinlurenHit'), yes: z.boolean() }),
    z.strictObject({ type: z.literal('fangshiRoles'), roles: boundedArray(role) }),
    z.strictObject({ type: z.literal('bingbiPlayer'), player: ref }),
    z.strictObject({ type: z.literal('dianxiaoerGuests'), players: z.tuple([ref, ref]) }),
    z.strictObject({ type: z.literal('sameAlignment'), players: z.tuple([ref, ref]), yes: z.boolean() }),
    z.strictObject({ type: z.literal('artistAnswer'), question: z.string().min(1).max(4096), answer: z.enum(['yes', 'no', 'unknown']) }),
    z.strictObject({ type: z.literal('savantStatements'), statements: z.tuple([z.string().min(1).max(4096), z.string().min(1).max(4096)]) }),
    z.strictObject({ type: z.literal('jugglerCount'), count: z.number().int().min(0).max(5) }),
    z.strictObject({ type: z.literal('demonKillerAmongTwo'), players: z.tuple([ref, ref]), trigger: z.literal('selection').optional() }),
    z.strictObject({ type: z.literal('madness'), source: z.literal('cerenovus'), role, untilDawn: z.number().int().nonnegative() }),
    z.strictObject({type:z.literal('identity'),role,alignment}),
    z.strictObject({ type: z.literal('wokeCount'), count: z.number().int().min(0).max(2) }),
    z.strictObject({ type: z.literal('outsiderRoles'), roles: boundedArray(role) }),
    z.strictObject({ type: z.literal('lunaticChoice'), player: ref, targets: boundedArray(ref), roles: boundedArray(role).optional() }),
    z.strictObject({
        type: z.literal('evilNeighborPairs'), count: z.number().int().nonnegative()
    }),
    z.strictObject({
        type: z.literal('evilNeighborCount'), count: z.number().int().nonnegative()
    }),
    z.strictObject({
        type: z.literal('demonMinionDistance'), count: z.number().int().nonnegative()
    }),
    z.strictObject({
        type: z.literal('deadEvilCount'), count: z.number().int().nonnegative()
    }),
    z.strictObject({
        type: z.literal('twoPlayersOneRole'), players: z.tuple([
            ref, ref
        ]), role
    }),
    z.strictObject({
        type: z.literal('demonAmongTwo'), players: z.tuple([
            ref, ref
        ]), yes: z.boolean()
    }),
    z.strictObject({
        type: z.literal('playerRole'), player: ref, role
    }),
    z.strictObject({
        type: z.literal('executedRole'), player: ref, role
    }),
    z.strictObject({
        type: z.literal('noTownsfolk')
    }), z.strictObject({
        type: z.literal('noOutsiders')
    }),
    z.strictObject({
        type: z.literal('noMinions')
    }), z.strictObject({
        type: z.literal('noExecutionToday')
    }),
    z.strictObject({
        type: z.literal('teamRecognition'), groupRole: z.enum(['legion', travelerRecognition]).optional(), audience:z.enum(['demon','minions']), demons:boundedArray(ref), minions:boundedArray(ref), marionetteSeats:boundedArray(seat).optional()
    }), z.strictObject({
        type: z.literal('alignmentPlayers'), alignment, players: boundedArray(ref)
    }), z.strictObject({type:z.literal('roleInPlay'),role,selected:z.literal(true).optional()}), z.strictObject({
        type: z.literal('abilityGrant'), role, direction: z.enum(['given', 'received'])
    }), z.strictObject({
        type: z.literal('evilRecognition'), demon: ref, minions: boundedArray(ref)
    }),
    z.strictObject({
        type: z.literal('demonBluffs'), bluffs: boundedArray(role)
    }),
]);
export type GameInformation = z.infer<typeof gameInformationSchema>;
export const journalAudienceSchema = z.discriminatedUnion('kind', [
    z.strictObject({
        kind: z.literal('public')
    }), z.strictObject({
        kind: z.literal('seat'), seat
    }), z.strictObject({
        kind: z.literal('truth')
    })
]);
export type JournalAudience = z.infer<typeof journalAudienceSchema>;
export const journalCategorySchema = z.enum([
    'process', 'publicAction', 'ability', 'state', 'ruling'
]);
export type JournalCategory = z.infer<typeof journalCategorySchema>;
const ability = {
    abilityKey: z.string().max(4096).min(1), role
};
export const announcementFactSchema = z.strictObject({key: role, seat, value: z.json()});
const abilityLineage = boundedArray(z.strictObject({role, mode: z.enum(['actual', 'simulated'])}));
const voteVisibility = z.enum(['blind', 'public']);
const concealedTally = {visibility: voteVisibility.optional(), tallyConcealed: z.literal(true).optional()};
const raisedHand = {voter: seat, inFavor: z.boolean(), votes: z.number().int().positive().safe().optional()};
export const journalEventSchema = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('phrase.triggered'), player: seat, phraseKey: role, channel: z.enum(['public', 'private']), count: z.number().int().positive().max(1000), intentId: role }),
    z.strictObject({type:z.literal('information.rulingRecorded'),...ability,reference:z.json(),policy:z.enum(['truthful','unrestricted','false','oneTrue','bothFalse','helpful','unhelpful']),abilityInstanceId:role.optional()}),
    z.strictObject({type:z.literal('interaction.applied'),ruleId:z.string().min(1).max(256),revision:z.string().min(1).max(256),stage:z.string().min(1).max(128)}),
    z.strictObject({type:z.literal('attack.declared'),...ability,abilityInstanceId:z.string().min(1).max(4096),sourceRole:role,
      abilityLineage:abilityLineage.optional(),livingDemonSeats:boundedArray(seat).optional(),
      mode:z.enum(['actual','simulated']),batchId:z.string().min(1).max(4096),night:z.number().int().positive(),
      kind:z.enum(['attack','charge','pass']),targets:boundedArray(seat),selectedRole:role.optional()}),
    z.strictObject({ type: z.literal('ability.announced'), text: z.string().trim().min(1).max(4096), fact: announcementFactSchema.optional() }),
    z.strictObject({
        type: z.literal('group-choice.resolved'), groupId: role, seat: z.number().int().nonnegative(),
        visibility: z.enum(['sealed', 'public']), value: z.json().optional(), optionLabel: z.string().max(4096).optional()
    }),
    z.strictObject({
        type: z.literal('game.started')
    }),
    z.strictObject({
        type: z.literal('game.ended'), winner: alignment, reason: z.string().max(4096)
    }),
    z.strictObject({
        type: z.literal('phase.changed'), phase: z.enum([
            'night', 'day'
        ]), stage: z.enum([
            'dawn', 'dusk', 'night', 'day'
        ]).optional()
    }),
    z.strictObject({
        type: z.literal('public.claim'), seat, claim: z.discriminatedUnion('type', [
            z.strictObject({ type: z.literal('slayer'), target: seat, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
            z.strictObject({ type: z.literal('moonchild'), target: seat, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/) }),
            z.strictObject({
                type: z.literal('statement'), text: z.string().max(4096)
            }), z.strictObject({
                type: z.literal('teamGuess'), guesses: boundedArray(z.strictObject({ target: ref, team: z.enum(['minion', 'demon']) })),
            }), z.strictObject({
                type: z.literal('roleGuess'), ability: role.optional(), guesses: boundedArray(z.strictObject({
                    target: ref, role
                }))
            }), z.strictObject({
                type: z.literal('custom'), tag: z.string().max(4096), text: z.string().max(4096).optional()
            })
        ])
    }),
    z.strictObject({ type: z.literal('declaration.resolved'), actor: seat, ability: role, target: seat, intentId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), died: z.boolean() }),
    z.strictObject({ type: z.literal('grimoire.display'), recipientSeat: seat, state: z.enum(['authorized', 'opened', 'collapsed', 'ended']) }),
    z.strictObject({
        type: z.literal('nomination.made'), nominator: nominee, nominee
    }),
    z.strictObject({
        type: z.literal('vote.cast'), ...concealedTally, privateDebits: z.literal(true).optional(), nominee, casts: boundedArray(z.strictObject({
            ...raisedHand, deadVoteConsumed: z.boolean()
        }))
    }),
    z.strictObject({
        type: z.literal('vote.handsShown'), nominee, casts: boundedArray(z.strictObject(raisedHand)),
    }),
    z.strictObject({type: z.literal('vote.completed'), nominator: nominee, nominee, visibility: voteVisibility}),
    z.strictObject({
        type: z.literal('vote.settled'), ...concealedTally, nominator: nominee, nominee, votes: z.number().int(), threshold: z.number().int(), tied: z.boolean(), invalidated: z.boolean(), result: z.enum([
            'passed', 'rejected'
        ])
    }),
    z.strictObject({
        type: z.literal('execution.resolved'), seat: nominee, died: z.boolean(), concealed: z.literal(true).optional()
    }),
    z.strictObject({
        type: z.literal('choice.made'), ...choicePresentation, chooserSeat: seat, displayRole: role, grantedByOther: z.literal(true).optional(), choiceKind: z.enum([
            'player', 'role'
        ]), selection: z.union([
            z.strictObject({
                seats: boundedArray(seat)
            }), z.strictObject({
                role, additionalRoles: boundedArray(role).optional()
            })
        ])
    }),
    z.strictObject({
        type: z.literal('choice.passed'), ...choicePresentation, chooserSeat: seat, displayRole: role, grantedByOther: z.literal(true).optional(), choiceKind: z.enum([
            'player', 'role'
        ])
    }),
    z.strictObject({
        type: z.literal('information.received'), recipientSeat: seat, displayRole: role.optional(), channel: z.enum([
            'ability', 'setup'
        ]), actualMessage: gameInformationSchema
    }),
    z.strictObject({
        type: z.literal('action.started'), ...ability, system:z.literal(true).optional(), abilityInstanceId:z.string().min(1).max(4096).optional(), sourceRole: role.optional(), abilityLineage: abilityLineage.optional(), mode: z.enum([
            'actual', 'simulated'
        ]), parentActionId: z.string().max(4096).optional()
    }),
    z.strictObject({
        type: z.literal('action.resolved'), ...ability, outcome: z.enum([
            'effective', 'ineffective', 'noChange', 'passed', 'scheduled'
        ]), referenceMessage: gameInformationSchema.optional(), consideredSeats: boundedArray(seat).optional(), reason: z.string().max(4096).optional(), targetSeat: seat.optional(), originActionId: z.string().max(4096).optional()
    }),
    z.strictObject({
        type: z.literal('death.resolved'),
        hostSeat: seat.optional(),
        bypassedPreventions: boundedArray(z.strictObject({ seat: seat.nullable(), role })).optional(),
        seat, outcome: z.enum([
            'killed', 'prevented', 'noChange'
        ]), preventedBy: boundedArray(z.strictObject({
            seat: seat.nullable(), role
        })).optional(), sourceSeat: seat.nullable(), tags: boundedArray(z.string().max(4096)), originActionId: z.string().max(4096).optional()
    }),
    z.strictObject({
        type: z.literal('life.changed'), seat, alive: z.boolean()
    }),
    z.strictObject({
        type: z.literal('life.announced'), seat, alive: z.boolean(), atDawn: z.boolean().optional()
    }),
    z.strictObject({
        type: z.literal('effect.changed'), effectId: z.string().max(4096), targetSeat: seat, kind: z.enum([
            'drunk', 'poisoned'
        ]), state: z.enum([
            'active', 'suspended', 'ended'
        ]), prevented: z.literal(true).optional(), sourceSeat: seat.nullable(), role, key: z.string().max(4096).optional(), originActionId: z.string().max(4096).optional()
    }),
    z.strictObject({
        type: z.literal('status.changed'), seat, before: status, after: status
    }),
    z.strictObject({
        type: z.literal('privateState.changed'), ownerSeat: seat, role, key: z.enum([
            'protection', 'master'
        ]), targetSeat: seat, state: z.enum([
            'active', 'ended'
        ])
    }),
    z.strictObject({
        type: z.literal('identity.changed'), seat, before: role, after: role
    }), z.strictObject({
        type: z.literal('alignment.changed'), seat, before: alignment, after: alignment
    }),
    z.strictObject({
        type: z.literal('ruling.made'), ...ability, rule: z.string().max(4096), targetSeat: seat.optional(), selectedRole: role.optional(), answer: z.union([
            z.string().max(4096), z.number(), z.boolean(), boundedArray(seat).max(1000), boundedArray(role).max(1000), gameInformationSchema, z.strictObject({
                role: role.optional(), team: team.optional(), alignment: alignment.optional()
            }),
            z.strictObject({seat,role}), z.array(z.array(role).min(1).max(3)).min(1).max(20),
            z.strictObject({reference:gameInformationSchema,message:gameInformationSchema}),
            z.strictObject({message:gameInformationSchema.refine(message => message.type === 'generalAdvantage')}),
            z.strictObject({message:gameInformationSchema,helpsTeamWin:z.boolean()}),
            z.strictObject({planId:role,revision:z.number().int().nonnegative().safe(),optionId:role,registrationVariantId:role.optional()}),
            z.strictObject({planId:role,revision:z.number().int().nonnegative().safe(),queryId:role,candidateIndex:z.number().int().nonnegative().safe()}),
            z.strictObject({message:gameInformationSchema,truths:z.tuple([z.boolean(),z.boolean()])})
        ]).optional()
    }),
    z.strictObject({
        type: z.literal('registration.resolved'), seat, askerSeat: seat.nullable(),
        query: z.strictObject({
            askerSeat: seat.nullable(), abilityRole: role.optional(), abilityInstanceId: z.string().max(4096).optional(),
            queryId:role.optional(),authorityRevision:role.optional(),eventRecordId:role.optional(), comparedRole: role.optional(),
            abilityMode: z.enum(['actual', 'simulated']).optional(), actionId: z.string().max(4096).optional(),
            actionKey: z.string().max(4096).optional(), purpose: z.enum(['demonKillerInformation', 'demonAmongTwo', 'slayerShot', 'firstNightInformation',
                'evilPairCount', 'evilNeighborCount', 'nominationTrigger', 'executedRole', 'selectedRole',
                'balloonistPrevious', 'balloonistCandidate', 'teamGuess']).optional(),
            targetSeat: seat, reading: z.enum(['role', 'team', 'alignment']),
        }).optional(), reading: z.enum([
            'role', 'team', 'alignment', 'status'
        ]), before: z.union([
            identity, status
        ]), after: z.union([
            identity, status
        ])
    }),
    z.strictObject({
        type: z.literal('setup.applied'), ...ability, countDelta: z.number().int().optional(), rule: z.string().max(4096), targetSeat: seat.optional(), selectedRole: role.optional()
    }),
    z.strictObject({
        type: z.literal('rule.applied'), ...ability, rule: z.string().max(4096), targetSeat: nominee.optional(),
        redirect: z.strictObject({ choiceSeq: z.number().int(), chooserSeat: seat, seat, sourceSeat: seat, sourceRole: role }).optional(), votesBefore: z.number().int().optional(), votesAfter: z.number().int().optional(), winner: alignment.optional()
    }),
]).superRefine((event, ctx) => {
    if (event.type === 'rule.applied' && event.targetSeat === STORYTELLER_SEAT && event.rule !== 'nominationInvalidated')
        ctx.addIssue({ code: 'custom', message: 'only a nomination may target the Storyteller' });
    if ((event.type === 'choice.made' || event.type === 'choice.passed')
        && event.choiceIndex !== undefined && event.choiceTotal !== undefined && event.choiceIndex > event.choiceTotal)
        ctx.addIssue({ code: 'custom', message: 'choice index exceeds the announced total' });
});
export type JournalEvent = z.infer<typeof journalEventSchema>;
const categories: Record<JournalEvent['type'], JournalCategory> = {
    'phrase.triggered': 'ruling', 'group-choice.resolved': 'publicAction',
    'game.started': 'process', 'game.ended': 'process', 'phase.changed': 'process',
    'ability.announced': 'publicAction', 'declaration.resolved': 'publicAction', 'grimoire.display': 'ability', 'public.claim': 'publicAction', 'nomination.made': 'publicAction', 'vote.completed': 'publicAction', 'vote.handsShown': 'publicAction', 'vote.cast': 'publicAction', 'vote.settled': 'publicAction', 'execution.resolved': 'publicAction',
    'choice.made': 'ability', 'choice.passed': 'ability', 'information.received': 'ability', 'information.rulingRecorded':'ruling', 'interaction.applied':'ruling', 'attack.declared':'ability', 'action.started': 'ability', 'action.resolved': 'ability', 'death.resolved': 'ability',
    'life.changed': 'state', 'life.announced': 'state', 'effect.changed': 'state', 'status.changed': 'state', 'identity.changed': 'state', 'alignment.changed': 'state', 'privateState.changed': 'state',
    'ruling.made': 'ruling', 'registration.resolved': 'ruling', 'setup.applied': 'ruling', 'rule.applied': 'ruling',
};
export const JOURNAL_CATEGORIES = journalCategorySchema.options;
export function journalCategory(event: JournalEvent): JournalCategory {
    return categories[event.type];
}
const publicTypes = new Set([
    'ability.announced', 'declaration.resolved', 'game.started', 'game.ended', 'phase.changed', 'public.claim', 'nomination.made', 'vote.completed', 'vote.handsShown', 'vote.cast', 'vote.settled', 'execution.resolved', 'life.announced'
]);
export const journalEntrySchema = z.strictObject({
    id: z.string().max(4096).min(1), seq: z.number().int().positive(), day: z.number().int().nonnegative(), phase: z.enum([
        'night', 'day'
    ]), category: journalCategorySchema, audience: journalAudienceSchema, privateAbility: z.literal(true).optional(), actorSeat: seat.optional(), actionId: z.string().max(4096).optional(), presentation: actionPresentationSchema.optional(), event: journalEventSchema
}).superRefine((entry, ctx) => {
    if (entry.category !== journalCategory(entry.event))
        ctx.addIssue({
            code: 'custom', message: 'event category mismatch'
        });
    if (journalEntryBytes(entry) > MAX_JOURNAL_ENTRY_BYTES)
        ctx.addIssue({
            code: 'custom', message: `journal entry exceeds ${MAX_JOURNAL_ENTRY_BYTES} bytes`
        });
    const event = entry.event;
    if (event.type === 'group-choice.resolved') {
        const valid = event.visibility === 'public' ? entry.audience.kind === 'public'
          : event.seat === 0 ? entry.audience.kind === 'truth' : entry.audience.kind === 'seat' && entry.audience.seat === event.seat;
        if (!valid) ctx.addIssue({code:'custom',message:'group result audience mismatch'});
        return;
    }
    if ((event.type === 'vote.cast' || event.type === 'vote.settled') && (event.tallyConcealed || event.visibility === 'blind' || event.type === 'vote.cast' && event.privateDebits)) {
        if (entry.audience.kind !== 'truth') ctx.addIssue({code: 'custom', message: 'concealed ballot requires truth audience'});
    } else if (publicTypes.has(event.type)) {
        if (entry.audience.kind !== 'public' && !(event.type === 'execution.resolved' && (entry.phase === 'night' || event.concealed) && entry.audience.kind === 'truth'))
            ctx.addIssue({
                code: 'custom', message: 'public fact requires public audience'
            });
    }
    else if (event.type === 'grimoire.display' || event.type === 'information.received' || event.type === 'choice.made' || event.type === 'choice.passed') {
        const recipient = event.type === 'information.received' || event.type === 'grimoire.display' ? event.recipientSeat : event.chooserSeat;
        if (entry.audience.kind !== 'seat' || entry.audience.seat !== recipient)
            ctx.addIssue({
                code: 'custom', message: 'recipient audience mismatch'
            });
    }
    else if (entry.audience.kind !== 'truth')
        ctx.addIssue({
            code: 'custom', message: 'mechanical truth requires truth audience'
        });
});
export type JournalEntry = z.infer<typeof journalEntrySchema>;
export const gameJournalSchema = z.strictObject({
    entries: z.array(journalEntrySchema), revealed: z.boolean()
});
export type GameJournal = z.infer<typeof gameJournalSchema>;
export type JournalInput = Pick<JournalEntry, 'audience' | 'event' | 'actorSeat' | 'actionId' | 'presentation' | 'privateAbility'>;
export type JournalViewer = {
    kind: 'storyteller';
} | {
    kind: 'player';
    seat: number;
} | {
    kind: 'spectator';
    fullTruth: boolean;
};
export interface JournalQueryOptions {
    afterSeq?: number;
    /** First private event of the current seat occupant, before public sequence renumbering. */
    privateSince?: number;
}
function freeze<T>(value: T): T {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}
export interface JournalState {
    gameId: string;
    dayNumber: number;
    phase: 'night' | 'day';
    journal: GameJournal;
}
/** Validate and freeze a complete synchronous batch without mutating authority. */
export function prepareGameEvents(state: JournalState, inputs: readonly JournalInput[]): JournalEntry[] {
    const previous = state.journal.entries.at(-1)?.seq ?? 0;
    return inputs.map((input, index) => {
        const seq = previous + index + 1;
        return freeze(journalEntrySchema.parse({
            ...input,
            id: `${state.gameId}:j${seq}`,
            seq,
            day: state.dayNumber,
            phase: state.phase,
            category: journalCategory(input.event),
        }));
    });
}
export function recordGameEvent(state: JournalState, input: JournalInput): JournalEntry {
    const entry = prepareGameEvents(state, [input])[0]!;
    state.journal.entries.push(entry);
    return entry;
}
export function revealJournal(journal: GameJournal): void {
    journal.revealed = true;
}
export function copyJournalEntry(entry: JournalEntry): JournalEntry {
    return journalEntrySchema.parse(entry);
}
/** Creates the same canonical entry shape with opaque viewer-local identity. */
export function projectJournalEntry(entry: JournalEntry, delivery: {
    seq: number;
    actionId?: string;
}): JournalEntry {
    const { actionId: _rawAction, presentation: _rawPresentation, ...copy } = copyJournalEntry(entry);
    return journalEntrySchema.parse({
        ...copy, id: `j${delivery.seq}`, seq: delivery.seq, ...(delivery.actionId ? {
            actionId: delivery.actionId
        } : {})
    });
}
export function journalEntriesFor(journal: GameJournal, viewer: JournalViewer, options: JournalQueryOptions = {}): readonly JournalEntry[] {
    const truth = viewer.kind === 'storyteller' || (viewer.kind === 'spectator' && viewer.fullTruth);
    if (truth)
        return journal.entries.filter(e => e.seq > (options.afterSeq ?? 0)).map(copyJournalEntry);
    if (journal.revealed)
        return disclosedJournal(journal.entries).filter(e => e.seq > (options.afterSeq ?? 0)).map(copyJournalEntry);
    const visible = journal.entries.filter(e => e.audience.kind === 'public' || (viewer.kind === 'player' && e.audience.kind === 'seat' && e.audience.seat === viewer.seat && e.seq >= (options.privateSince ?? 0)));
    const actions = new Map<string, string>();
    return visible.map((entry, index) => {
        if (entry.actionId && !actions.has(entry.actionId))
            actions.set(entry.actionId, `a${actions.size + 1}`);
        return projectJournalEntry(entry, {
            seq: index + 1, ...(entry.actionId ? {
                actionId: actions.get(entry.actionId)!
            } : {})
        });
    }).filter(e => e.seq > (options.afterSeq ?? 0));
}
export function resolveJournalViewer(viewer: {
    kind: 'storyteller';
} | {
    kind: 'player';
    seat: number;
} | {
    kind: 'spectator';
}, setup: {
    spectatorVisibility: 'public' | 'storyteller';
}): JournalViewer {
    return viewer.kind === 'spectator' ? {
        ...viewer, fullTruth: setup.spectatorVisibility === 'storyteller'
    } : viewer;
}
