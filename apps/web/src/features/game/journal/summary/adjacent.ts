import type { JournalEntry, JournalEvent } from '@ticktale/core';
import { tableDuplicate } from '../../table-extras/summary';
import { verdictReasonText } from '@ticktale/characters/journal-text';
import { journalRoleName } from '../journalRendering';
import { joinNames, joinSubjects, seatName, voteSettledText, type JournalReader } from '../summaryText';
import {
  eventOf, eventsOf, makeRow, protectionNames, selectedMessageTargets,
  type JournalSummary,
} from './shared';
import { matchesAssignmentReceipt, redirectedAttack } from './folds';
import { summarizeEffectsAndStatuses, summarizePrivateStates } from './effects';
import { actionSummary } from './action/actionSummary';

function renderDawnRow(entries: readonly JournalEntry[], reader: JournalReader): string {
  const deaths = entries.flatMap(entry => entry.event.type === 'life.announced' && !entry.event.alive ? [entry.event.seat] : []);
  const revivals = entries.flatMap(entry => entry.event.type === 'life.announced' && entry.event.alive ? [entry.event.seat] : []);
  const clauses = [
    deaths.length ? `昨夜${joinSubjects(deaths, reader)}死亡` : '',
    revivals.length ? `${deaths.length ? '' : '昨夜'}${joinSubjects(revivals, reader)}复活` : '',
  ].filter(Boolean);
  return clauses.length ? `天亮了，${clauses.join('，')}。` : '天亮了，昨夜无人死亡。';
}

interface AdjacentContext {
  readonly combined: JournalSummary[];
  readonly previous: JournalSummary;
  readonly row: JournalSummary;
  readonly current: JournalEntry;
  readonly prior: JournalEntry;
  readonly event: JournalEvent;
  readonly reader: JournalReader;
  readonly readerAt: (seq: number) => JournalReader;
  readonly history: readonly JournalEntry[];
}

type AdjacentRule = (context: AdjacentContext) => boolean;

const bansheeRule: AdjacentRule = ({ combined, previous, row, current, prior, event, reader }) => {
  if (event.type !== 'ability.announced' || event.fact?.key !== 'banshee.activation' || event.fact.value !== true) return false;
  const seat = event.fact.seat;
  const publicDeath = prior.event.type === 'life.announced' && !prior.event.alive && prior.event.seat === seat;
  const attack = publicDeath ? combined.at(-2) : previous;
  const resolved = attack && eventsOf(attack.entries, 'death.resolved').some(item => item.seat === seat && item.outcome === 'killed');
  const choice = attack && eventOf(attack.entries, 'choice.made');
  const chosen = choice && 'seats' in choice.selection && choice.selection.seats.length === 1 && choice.selection.seats[0] === seat;
  if (attack && reader.storyteller && (resolved || publicDeath && chosen && attack.entries[0]?.day === current.day
    && attack.entries[0]?.phase === current.phase)) {
    if (publicDeath) combined.pop();
    const death = resolved ? attack.text.replace(/。$/u, '') : attack.text.replace(/。$/u, '，对方死亡');
    combined[combined.length - 1] = makeRow([...attack.entries, ...(publicDeath ? previous.entries : []), ...row.entries],
      death + '并触发报丧女妖的能力。');
    return true;
  }
  if (publicDeath) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
    return true;
  }
  return false;
};

const klutzClaimRule: AdjacentRule = ({ combined, previous, row, prior, reader }) => {
  if (!((reader.storyteller || reader.settlement) && prior.event.type === 'public.claim'
    && prior.event.claim.type === 'custom' && prior.event.claim.tag === 'klutz'
    && row.entries.every(item => ['action.started', 'action.resolved'].includes(item.event.type)))) return false;
  const { seat, claim } = prior.event;
  if (row.entries.some(item => item.actorSeat === seat && item.event.type === 'action.resolved'
    && item.event.role === 'klutz' && item.event.targetSeat === Number(claim.text) && item.event.outcome === 'effective')) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
    return true;
  }
  return false;
};

const damselClaimRule: AdjacentRule = ({ combined, previous, row, prior, reader }) => {
  if (reader.storyteller && prior.event.type === 'public.claim' && prior.event.claim.type === 'roleGuess'
    && prior.event.claim.ability === 'damsel' && row.entries.some(item => item.event.type === 'action.resolved'
      && item.event.role === 'damsel' && item.event.abilityKey === 'guess')
    && row.entries.every(item => ['action.started', 'action.resolved'].includes(item.event.type))) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
    return true;
  }
  return false;
};

const redirectedAttackRule: AdjacentRule = ({ combined, previous, row, reader }) => {
  const redirected = (reader.storyteller || reader.settlement) && redirectedAttack(previous.entries, row.entries, reader);
  if (redirected) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], redirected);
    return true;
  }
  return false;
};

const assignmentReceiptRule: AdjacentRule = ({ combined, previous, row, current, reader }) => {
  if (reader.storyteller && row.entries.length === 1 && matchesAssignmentReceipt(previous, current)) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
    return true;
  }
  return false;
};

// Both providers of a jinx may record the same claim. Only collapse the
// contiguous chain that agrees with the actual verdict, keeping its evidence.
const jinxVerdictRule: AdjacentRule = ({ combined, row, current, event, reader }) => {
  if (!((reader.storyteller || reader.settlement) && event.type === 'game.ended')) return false;
  let start = combined.length;
  let verdict: string | undefined;
  let transformed = false;
  while (start > 0) {
    const candidate = combined[start - 1]!;
    const entry = candidate.entries[0]!;
    if (candidate.entries.length !== 1 || entry.day !== current.day || entry.phase !== current.phase) break;
    const fact = entry.event;
    if (fact.type === 'rule.applied' && fact.winner === event.winner && fact.rule === event.reason) {
      verdict ??= candidate.text;
      transformed ||= fact.abilityKey === 'winTransform';
    } else if (transformed && fact.type === 'rule.applied' && fact.abilityKey === 'winClaim'
      && fact.winner && fact.winner !== event.winner) {
      const cause = verdictReasonText(fact.rule, fact.winner);
      if (!cause) break;
      verdict = `${cause}。${verdict}`;
      start--;
      break;
    } else if (!verdict || fact.type !== 'interaction.applied' || fact.stage !== 'winCondition') break;
    start--;
  }
  if (verdict) {
    const facts = combined.splice(start).flatMap(item => item.entries);
    combined.push(makeRow([...facts, ...row.entries], verdict));
    return true;
  }
  return false;
};

const appearedDeadExecutionRule: AdjacentRule = ({ combined, previous, row, current, event, reader }) => {
  if (reader.storyteller && event.type === 'execution.resolved' && event.died
    && previous.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'appearedDead'
      && item.event.targetSeat === event.seat)) {
    const initial = combined.at(-2);
    const transition = initial?.entries.length === 1 ? initial.entries[0] : undefined;
    const includeTransition = transition?.day === current.day && transition.phase === current.phase
      && transition.event.type === 'life.changed' && !transition.event.alive && transition.event.seat === event.seat;
    const facts = combined.splice(includeTransition ? -2 : -1).flatMap(item => item.entries);
    combined.push(makeRow([...facts, ...row.entries], `${seatName(event.seat, reader)}被处决，首次死亡后仍然存活，对外显示为死亡。`));
    return true;
  }
  return false;
};

const psychopathClaimRule: AdjacentRule = ({ combined, previous, row, prior, reader }) => {
  if (reader.storyteller && prior.event.type === 'public.claim' && prior.event.claim.type === 'custom'
    && prior.event.claim.tag === 'psychopath') {
    const [death, extra] = eventsOf(row.entries, 'death.resolved');
    if (!extra && death?.seat === Number(prior.event.claim.text) && death.sourceSeat === prior.event.seat
      && row.entries.every(({ event }) => ['death.resolved', 'action.started', 'action.resolved', 'ruling.made', 'rule.applied'].includes(event.type))
      && !death.bypassedPreventions?.length && death.hostSeat === undefined
      && (death.outcome === 'killed' || death.outcome === 'prevented' && death.preventedBy?.length === 1
        && death.preventedBy[0]!.seat === death.seat)) {
      const outcome = death.outcome === 'killed' ? '对方死亡' : '对方凭自身能力免于死亡';
      combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text.replace(/。$/u, '') + '，' + outcome + '。');
      return true;
    }
  }
  return false;
};

const protectedExecutionRule: AdjacentRule = ({ combined, previous, row, prior, event, reader }) => {
  if (reader.storyteller && event.type === 'execution.resolved' && !event.died
    && eventsOf(previous.entries, 'death.resolved').length === 1
    && previous.entries.every(({ event }) => ['death.resolved', 'action.started', 'action.resolved', 'rule.applied', 'ruling.made'].includes(event.type))
    && prior.event.type === 'death.resolved' && prior.event.outcome === 'prevented' && prior.event.tags.includes('execution')
    && prior.event.seat === event.seat && prior.event.preventedBy?.length) {
    const protection = prior.event.preventedBy.length === 1 && prior.event.preventedBy[0]!.seat === event.seat
      ? journalRoleName(prior.event.preventedBy[0]!.role) : protectionNames(prior.event, reader);
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries],
      `${seatName(event.seat, reader)}被处决，因${protection}的保护未死亡。`);
    return true;
  }
  return false;
};

const immediateExecutionDeathRule: AdjacentRule = ({ combined, previous, row, event, reader }) => {
  if (reader.storyteller && event.type === 'execution.resolved' && event.died
    && previous.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'immediateExecution')
    && eventsOf(previous.entries, 'action.resolved').some(result => result.targetSeat === event.seat)) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text.replace(/被处决。$/u, '被处决并死亡。'));
    return true;
  }
  return false;
};

const virginNominationRule: AdjacentRule = ({ combined, previous, row, prior, reader }) => {
  if (reader.storyteller && prior.event.type === 'nomination.made'
    && row.entries.some(item => item.event.type === 'rule.applied' && item.event.rule === 'immediateExecution')
    && row.entries.some(item => item.event.type === 'action.started' && item.event.role === 'virgin')
    && eventsOf(row.entries, 'action.resolved').some(result => prior.event.type === 'nomination.made' && result.targetSeat === prior.event.nominator)) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
    return true;
  }
  return false;
};

// Public delivery may split a single multi-target action into many rows.
const multiTargetDeathRule: AdjacentRule = ({ combined, previous, row, current, prior, event, reader }) => {
  if ((reader.storyteller || reader.settlement) && event.type === 'death.resolved' && event.sourceSeat !== null && event.outcome === 'killed'
    && !event.bypassedPreventions?.length && current.actionId && current.actionId === prior.actionId
    && [...previous.entries, ...row.entries].every(item => item.event.type === 'death.resolved'
      && item.event.hostSeat === undefined && item.event.originActionId === event.originActionId && item.event.tags.join() === event.tags.join()
      && item.event.outcome === 'killed' && item.event.sourceSeat === event.sourceSeat && !item.event.bypassedPreventions?.length)) {
    const all = [...previous.entries, ...row.entries];
    combined[combined.length - 1] = makeRow(all, seatName(event.sourceSeat, reader) + '的能力导致'
      + joinNames(eventsOf(all, 'death.resolved').map(d => d.seat), reader) + '死亡。');
    return true;
  }
  return false;
};

// 1. Dawn phase change + consecutive dawn life announcements:
const dawnLifeRule: AdjacentRule = ({ combined, previous, row, event, reader }) => {
  const previousFirst = previous.entries[0]!;
  if (row.entries.length === 1 && event.type === 'life.announced' && event.atDawn !== false
    && (event.atDawn || !previous.entries.some(item => item.event.type === 'life.announced' && item.event.atDawn))
    && previousFirst.event.type === 'phase.changed' && previousFirst.event.stage === 'dawn'
    && previous.entries.every((item, idx) => idx === 0 || item.event.type === 'life.announced')) {
    const mergedEntries = [...previous.entries, ...row.entries];
    combined[combined.length - 1] = makeRow(mergedEntries, renderDawnRow(mergedEntries, reader));
    return true;
  }
  return false;
};

// A concealed tally has a public receipt as well as a private result.
const concealedTallyRule: AdjacentRule = ({ combined, previous, row, prior, event, reader }) => {
  if (reader.storyteller && event.type === 'vote.completed' && prior.event.type === 'vote.settled'
    && prior.event.nominee === event.nominee && prior.event.nominator === event.nominator) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
    return true;
  }
  return false;
};

// Only collapse adjacent nominations. A trigger (for example a death)
// between nomination and voting needs its cause to appear first.
const voteSettledRule: AdjacentRule = ({ combined, row, current, prior, event, reader }) => {
  if (event.type !== 'vote.settled') return false;
  const cast = prior.event.type === 'vote.cast' && prior.event.nominee === event.nominee ? prior.event : undefined;
  const priorVote = combined.at(cast ? -2 : -1);
  const invalidation = priorVote?.entries.length === 1 ? eventOf(priorVote.entries, 'rule.applied') : undefined;
  const legion = event.invalidated && invalidation?.rule === 'nominationInvalidated' && invalidation.role === 'legion'
    && invalidation.targetSeat === event.nominee && priorVote?.entries[0]?.day === current.day
    && priorVote.entries[0].phase === current.phase;
  const adjacent = legion ? combined.at(cast ? -3 : -2) : priorVote;
  const matches = (entry?: JournalEntry) => entry?.event.type === 'nomination.made'
    && entry.day === current.day && entry.phase === current.phase
    && entry.event.nominator === event.nominator && entry.event.nominee === event.nominee;
  const merge = matches(adjacent?.entries[0]);
  const separate = (reader.settlement || reader.storyteller) && !merge && combined.some(item => matches(item.entries[0]));
  if (legion || cast || merge || separate) {
    const joined = [...row.entries];
    if (cast) joined.unshift(...combined.pop()!.entries);
    if (legion) joined.unshift(...combined.pop()!.entries);
    if (merge) joined.unshift(...combined.pop()!.entries);
    combined.push(makeRow(joined, voteSettledText(event, reader, cast, !separate, legion)));
    return true;
  }
  return false;
};

// A death may trigger a change of role before the public outcome arrives.
// Match the declaration by intent, leaving independent consequences in place.
const slayerDeclarationRule: AdjacentRule = ({ combined, row, current, event, reader }) => {
  if (!(event.type === 'declaration.resolved' && event.ability === 'slayer')) return false;
  const index = combined.findLastIndex(({ entries: [first] }) => first?.phase === current.phase && first.day === current.day
    && first.event.type === 'public.claim' && first.event.claim.type === 'slayer'
    && first.event.claim.intentId === event.intentId && first.event.seat === event.actor && first.event.claim.target === event.target);
  const claim = combined[index];
  if (!(claim && claim.entries.length === 1)) return false;
  const hit = combined[index + 1];
  const deaths = hit && eventsOf(hit.entries, 'death.resolved');
  const death = deaths?.[0];
  const linked = reader.storyteller && event.died && hit && deaths?.length === 1 && death?.outcome === 'killed'
    && death.seat === event.target && death.sourceSeat === event.actor && !death.bypassedPreventions?.length
    && hit.entries.every(({ event: fact }) => fact.type === 'death.resolved'
      || fact.type === 'rule.applied' && fact.rule === 'abilityConsumed' && fact.abilityKey === 'shot'
      || (fact.type === 'action.started' || fact.type === 'action.resolved') && fact.abilityKey === 'shot');
  const facts = linked ? combined.splice(index + 1, 1)[0]!.entries : [];
  const text = claim.text.replace(/。$/u, '') + (event.died
    ? event.actor === event.target ? '，自己死亡。' : '，对方死亡。' : '，无事发生。');
  combined[index] = makeRow([...claim.entries, ...facts, ...row.entries], text);
  return true;
};

const lifeAnnouncementAfterDeathRule: AdjacentRule = ({ combined, previous, row, prior, event }) => {
  if (event.type === 'life.announced' && !event.alive &&
    ((prior.event.type === 'execution.resolved' && prior.event.died && prior.event.seat === event.seat) ||
     (prior.event.type === 'declaration.resolved' && prior.event.died && prior.event.target === event.seat))) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
    return true;
  }
  return false;
};

// 4. Unlinked dusk/dawn effect expirations & status recoveries (e.g. Sailor, Innkeeper, Courtier, Minstrel, Poisoner):
const unlinkedEffectMergeRule: AdjacentRule = ({ combined, previous, row, current, prior, event, reader }) => {
  if (!current.actionId && !prior.actionId
    && (event.type === 'effect.changed' || event.type === 'status.changed')
    && previous.entries.every(item => !item.actionId && (item.event.type === 'effect.changed' || item.event.type === 'status.changed'))) {
    const effects = eventsOf(previous.entries, 'effect.changed');
    const canMergeEffect = event.type === 'effect.changed' && effects.length > 0
      && effects[0]!.sourceSeat === event.sourceSeat && effects[0]!.role === event.role
      && effects[0]!.kind === event.kind && effects[0]!.state === event.state;
    const canMergeStatus = event.type === 'status.changed' && effects.some(eff => eff.targetSeat === event.seat);
    if (canMergeEffect || canMergeStatus) {
      const mergedEntries = [...previous.entries, ...row.entries];
      combined[combined.length - 1] = makeRow(mergedEntries, summarizeEffectsAndStatuses(mergedEntries, reader).join(''));
      return true;
    }
  }
  return false;
};

// 5. Unlinked simultaneous privateState expirations (e.g. Innkeeper's two protections ending at dawn):
const unlinkedPrivateStateMergeRule: AdjacentRule = ({ combined, previous, row, current, prior, event, reader }) => {
  if (!current.actionId && !prior.actionId && event.type === 'privateState.changed'
    && previous.entries.every(item => !item.actionId && item.event.type === 'privateState.changed'
      && item.event.ownerSeat === event.ownerSeat && item.event.role === event.role
      && item.event.key === event.key && item.event.state === event.state)) {
    const mergedEntries = [...previous.entries, ...row.entries];
    combined[combined.length - 1] = makeRow(mergedEntries, summarizePrivateStates(mergedEntries, reader).join(''));
    return true;
  }
  return false;
};

// 6. Action-linked identity receipt right after an action row that already recorded that seat's role/alignment change:
const actionIdentityReceiptRule: AdjacentRule = ({ combined, previous, row, current, prior, event, reader, readerAt, history }) => {
  if (reader.selfSeat === undefined && row.entries.length === 1 && current.actionId && prior.actionId === current.actionId
    && event.type === 'information.received' && event.channel === 'setup' && event.actualMessage.type === 'identity'
    && previous.entries.some(item =>
      (item.event.type === 'identity.changed' && item.event.seat === event.recipientSeat) ||
      (item.event.type === 'alignment.changed' && item.event.seat === event.recipientSeat))) {
    const mergedEntries = [...previous.entries, ...row.entries];
    // 身份通知到达时已完成换角。重排原行动仍应使用发起时的座次。
    const original = readerAt(previous.entries[0]!.seq);
    combined[combined.length - 1] = makeRow(mergedEntries, actionSummary(mergedEntries, history, { ...original, selfSeat: undefined }));
    return true;
  }
  return false;
};

// 7. Drop redundant Fortune Teller choice-only row when immediately followed by its demonAmongTwo receipt:
const demonAmongTwoRule: AdjacentRule = ({ combined, previous, row, event }) => {
  if (event.type === 'information.received' && event.actualMessage.type === 'demonAmongTwo'
    && previous.entries.every(item => item.event.type === 'choice.made' || item.event.type === 'action.started')
    && previous.entries.some(item => item.event.type === 'choice.made' && item.event.chooserSeat === event.recipientSeat
      && selectedMessageTargets([item.event], event.actualMessage))) {
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], row.text);
    return true;
  }
  return false;
};

const adjacentRules: readonly AdjacentRule[] = [
  ({ combined, previous, row }) => {
    const keep = tableDuplicate(previous.entries, row.entries);
    if (!keep) return false;
    combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], keep === 'previous' ? previous.text : row.text);
    return true;
  },
  bansheeRule,
  klutzClaimRule,
  damselClaimRule,
  redirectedAttackRule,
  assignmentReceiptRule,
  jinxVerdictRule,
  appearedDeadExecutionRule,
  psychopathClaimRule,
  protectedExecutionRule,
  immediateExecutionDeathRule,
  virginNominationRule,
  multiTargetDeathRule,
  dawnLifeRule,
  concealedTallyRule,
  voteSettledRule,
  slayerDeclarationRule,
  lifeAnnouncementAfterDeathRule,
  unlinkedEffectMergeRule,
  unlinkedPrivateStateMergeRule,
  actionIdentityReceiptRule,
  demonAmongTwoRule,
];

export function combineAdjacentRows(rows: JournalSummary[], readerAt: (seq: number) => JournalReader, history: readonly JournalEntry[]): JournalSummary[] {
  const combined: JournalSummary[] = [];
  for (const row of rows) {
    const previous = combined.at(-1);
    const current = row.entries[0]!;
    const reader = readerAt(current.seq);
    const prior = previous?.entries.at(-1);
    if (!previous || !prior || current.day !== prior.day || current.phase !== prior.phase) {
      combined.push(row);
      continue;
    }
    const context: AdjacentContext = {
      combined, previous, row, current, prior, event: current.event, reader, readerAt, history,
    };
    if (!adjacentRules.some(rule => rule(context))) combined.push(row);
  }
  return combined;
}
