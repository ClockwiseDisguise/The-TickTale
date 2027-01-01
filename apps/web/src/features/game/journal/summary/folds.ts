import type { JournalEntry } from '@ticktale/core';
import { assignmentChoices, subject, survivalClause, type JournalReader } from '../summaryText';
import { deathOutcomeClause, eventOf, eventsOf, makeRow, type JournalSummary } from './shared';

/** A redirected attack is one event for the reader, even though the target runs a nested ability. */
export function redirectedAttack(attack: JournalEntry[], redirect: JournalEntry[], reader: JournalReader): string | undefined {
  const transfer = eventOf(redirect, 'rule.applied');
  if (transfer?.rule !== 'redirect' || transfer.targetSeat === undefined) return;
  const parent = eventOf(redirect, 'action.started')?.parentActionId;
  if (!parent || !attack.some(entry => entry.actionId === parent)) return;
  const [blocked, other] = eventsOf(attack, 'death.resolved');
  const [substitute, extra] = eventsOf(redirect, 'death.resolved');
  if (!blocked || other || !substitute || extra || blocked.outcome !== 'prevented'
    || blocked.sourceSeat === null || blocked.sourceSeat !== substitute.sourceSeat || substitute.seat !== transfer.targetSeat
    || !blocked.preventedBy?.some(p => p.seat === blocked.seat && p.role === transfer.role)) return;
  const [choice, more] = eventsOf(attack, 'choice.made');
  if (!choice || more || choice.chooserSeat !== blocked.sourceSeat || !('seats' in choice.selection)
    || choice.selection.seats.length !== 1 || choice.selection.seats[0] !== blocked.seat) return;
  if ([...attack, ...redirect].some(entry => !['action.started', 'action.resolved', 'choice.made', 'rule.applied',
    'attack.declared', 'ruling.made', 'death.resolved', 'life.changed'].includes(entry.event.type))) return;
  const attacker = subject(choice.chooserSeat, choice.displayRole, reader);
  const target = subject(blocked.seat, transfer.role, reader);
  const ownProtection = substitute.preventedBy?.find(item => item.seat === substitute.seat);
  const replacement = subject(substitute.seat, ownProtection?.role, reader);
  const result = substitute.outcome === 'killed' && !substitute.bypassedPreventions?.length
    ? `${replacement}代为死亡`
    : substitute.outcome === 'prevented'
      ? `${replacement}代其承受袭击，${survivalClause(substitute, reader)}`
      : deathOutcomeClause(substitute, blocked.sourceSeat, reader, true);
  return `${attacker}袭击了${target}，${result}。`;
}

// A prevention can be recorded just before the death or after its action
// envelope. Link only adjacent, matching results with no other consequences.
export function foldProtectionRows(rows: JournalSummary[]): JournalSummary[] {
  const output: JournalSummary[] = [];
  for (const row of rows) {
    const last = output.at(-1);
    const a = last?.entries[0];
    const b = row.entries[0]!;
    if (last && a && a.day === b.day && a.phase === b.phase) {
      const [effect, detail] = eventOf(last.entries, 'death.resolved') ? [last, row] : [row, last];
      const death = eventOf(effect.entries, 'death.resolved');
      const result = eventOf(detail.entries, 'action.resolved');
      if (death?.outcome === 'prevented' && result?.outcome === 'effective' && result.targetSeat === death.seat
        && death.preventedBy?.some(p => p.role === result.role && p.seat === detail.entries[0]?.actorSeat)
        && detail.entries.every(({ event }) => event.type === 'action.started' || event.type === 'action.resolved'
          || event.type === 'rule.applied' && event.rule === 'abilityConsumed' || event.type === 'ruling.made')) {
        output[output.length - 1] = makeRow([...detail.entries, ...effect.entries], effect.text);
        continue;
      }
    }
    output.push(row);
  }
  return output;
}

// A public notice can split one action into a choice, an announcement and a
// successful completion. Keep the public event for filtering and inspection.
export function foldActionOutcomes(rows: JournalSummary[]): JournalSummary[] {
  const output: JournalSummary[] = [];
  const actions = new Map<string, number>();
  const observations = new Map<number, number>();
  for (const row of rows) {
    const first = row.entries[0]!;
    const result = eventOf(row.entries, 'action.resolved');
    const id = first.actionId;
    const index = id ? actions.get(id) : undefined;
    const earlier = index === undefined ? undefined : output[index];
    const samePeriod = (other: JournalSummary) =>
      other.entries[0]?.day === first.day && other.entries[0]?.phase === first.phase;
    const previous = output.at(-1);
    // While the night is running the choice and public notice are delivered
    // before the private ruling. Fold on the facts already visible to this reader.
    if (previous && samePeriod(previous) && first.event.type === 'ability.announced'
      && first.event.text === '恐惧之灵选择了一名新玩家。'
      && previous.entries.some(({ actionId, event }) => (!id || !actionId || actionId === id)
        && event.type === 'choice.made' && event.displayRole === 'fearmonger')) {
      output[output.length - 1] = makeRow([...previous.entries, ...row.entries], previous.text);
      continue;
    }
    if (earlier && samePeriod(earlier) && result?.outcome === 'effective'
      && row.entries.every(item => item.event.type === 'action.resolved')) {
      const target = result.targetSeat;
      const chosen = earlier.entries.some(({ event }) => event.type === 'choice.made'
        && event.chooserSeat === first.actorSeat && 'seats' in event.selection
        && target !== undefined && event.selection.seats.includes(target));
      const killed = earlier.entries.some(({ event }) => event.type === 'death.resolved'
        && event.outcome === 'killed' && event.seat === target);
      if (chosen || killed) {
        output[index!] = makeRow([...earlier.entries, ...row.entries], earlier.text);
        continue;
      }
    }
    if (first.actorSeat !== undefined && result?.abilityKey === 'observe' && result.outcome === 'scheduled')
      observations.set(first.actorSeat, output.length);
    if (first.actorSeat !== undefined && result?.abilityKey === 'malady-death' && result.outcome === 'effective') {
      const at = observations.get(first.actorSeat);
      const observed = at === undefined ? undefined : output[at];
      if (observed && samePeriod(observed) && eventOf(observed.entries, 'action.resolved')?.targetSeat === result.targetSeat
        && eventOf(row.entries, 'death.resolved')?.outcome === 'killed') {
        output[at!] = makeRow([...observed.entries, ...row.entries],
          observed.text.replace(/。$/u, '，因对方醉酒或中毒而死亡。'));
        continue;
      }
    }
    if (id) actions.set(id, output.length);
    output.push(row);
  }
  return output;
}

/** Deferred setup deals in seat order, outside the originating action. Before
 * the night commits, the host sees only the indexed choices and deliveries.
 * Require an exact match and consume each recipient at most once. */
export function matchesAssignmentReceipt(previous: JournalSummary, current: JournalEntry) {
  const { event, actionId } = current;
  if (current.day !== 0 || current.phase !== 'night' || event.type !== 'information.received'
    || event.channel !== 'setup' || event.actualMessage.type !== 'identity' || event.actualMessage.alignment !== 'evil') return false;
  const entries = previous.entries;
  const source = entries[0]?.actionId;
  if (!source || actionId && actionId !== source
    || eventsOf(entries, 'information.received').some(item => item.recipientSeat === event.recipientSeat)) return false;
  const { recipientSeat, actualMessage } = event;
  const result = eventOf(entries, 'action.resolved');
  if (result) return result.abilityKey === 'assignMinions' && result.outcome === 'effective'
    && eventsOf(entries, 'identity.changed').some(change => change.seat === recipientSeat && change.after === actualMessage.role);
  const plan = assignmentChoices(eventsOf(entries, 'choice.made'));
  return !!plan && plan.roles.length === plan.seats.length && plan.roles[plan.seats.indexOf(recipientSeat)] === actualMessage.role;
}
