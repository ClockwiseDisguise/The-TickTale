import type { JournalEntry } from '@ticktale/core';
import { effectClause, privateStateClause } from '@ticktale/characters/journal-text';
import { journalRoleName } from '../journalRendering';
import {
  changedStatus, factionName, identityClause, joinList, joinNames, seatName, sentence, subject, type JournalReader,
} from '../summaryText';
import { actorSubjectWithSource, eventsOf, type EventOf } from './shared';

export function summarizeEffectsAndStatuses(
  entries: readonly JournalEntry[],
  reader: JournalReader,
): string[] {
  const effects = eventsOf(entries, 'effect.changed');
  const statuses = eventsOf(entries, 'status.changed');
  const out: string[] = [];
  const handled = new Set<EventOf<'status.changed'>>();

  // Group multi-target effects sharing the same source, role, kind, and state (e.g. Minstrel mass drunkenness).
  const groups = new Map<string, EventOf<'effect.changed'>[]>();
  for (const effect of effects) {
    const key = `${effect.sourceSeat}:${effect.role}:${effect.kind}:${effect.key ?? ''}:${effect.prevented ? 'prevented' : effect.state}`;
    const list = groups.get(key) ?? [];
    list.push(effect);
    groups.set(key, list);
  }

  for (const group of groups.values()) {
    const first = group[0]!;
    const source = entries.find(entry => entry.event.type === 'action.started'
      && entry.actorSeat === first.sourceSeat && entry.event.role === first.role)?.event;
    const sourceWho = first.sourceSeat === null ? '说书人'
      : reader.storyteller && source?.type === 'action.started' && source.sourceRole !== first.role
        ? actorSubjectWithSource(first.sourceSeat, first.role, source, reader).who
        : subject(first.sourceSeat, first.role, reader);
    const targets = group.map(effect => effect.targetSeat);
    const labels = joinNames(targets, reader);
    const recovered: number[] = [];
    // Match one actual transition, never all changes to the same seat. Expiry alone
    // does not mean a player recovered (another source may still be active).
    for (const effect of group) {
      if (effect.prevented || effect.state === 'suspended') continue;
      const kind = effect.kind;
      const other = kind === 'drunk' ? 'poisoned' : 'drunk';
      const change = statuses.find(s => !handled.has(s) && s.seat === effect.targetSeat
        && s.before.alive === s.after.alive && s.before[other] === s.after[other]
        && s.before[kind] !== s.after[kind] && s.after[kind] === (effect.state === 'active'));
      if (!change) continue;
      handled.add(change);
      if (effect.state === 'ended') recovered.push(effect.targetSeat);
    }
    if (!first.prevented && first.state === 'active' && first.key === 'village-idiot-extra') {
      const grant = source?.type === 'action.started' && source.sourceRole && source.sourceRole !== first.role ? `${sourceWho}时，` : '';
      out.push(`${grant}说书人指定${labels}持续醉酒。`);
    } else if (!first.prevented && first.state === 'active' && first.key === 'interaction.alchemist-organ-grinder' && group.length > 1) {
      out.push(`炼金术士与街头风琴手的相克使${labels}同时醉酒。`);
    } else {
      const self = targets.length === 1 && first.sourceSeat === first.targetSeat;
      const all = recovered.length === targets.length;
      const clause = effectClause(first, sourceWho, labels, self, all);
      const partial = recovered.length && !all ? `，其中${joinNames(recovered, reader)}${first.kind === 'drunk' ? '已醒酒' : '已解毒'}` : '';
      out.push(sentence(clause + partial));
    }
  }

  for (const status of statuses) {
    if (!handled.has(status)) out.push(sentence(changedStatus(status, reader)));
  }
  return out;
}

export function summarizePrivateStates(entries: readonly JournalEntry[], reader: JournalReader): string[] {
  const states = eventsOf(entries, 'privateState.changed');
  if (!states.length) return [];
  const [ended, active] = states;
  if (states.length === 2 && ended?.key === 'master' && ended.state === 'ended'
    && active?.key === 'master' && active.state === 'active' && ended.ownerSeat === active.ownerSeat && ended.role === active.role) {
    const verb = ended.targetSeat === active.targetSeat ? '继续以' : '改选';
    return [`${subject(active.ownerSeat, active.role, reader)}${verb}${seatName(active.targetSeat, reader)}为主人。`];
  }
  const groups = new Map<string, EventOf<'privateState.changed'>[]>();
  for (const item of states) {
    const key = `${item.ownerSeat}:${item.role}:${item.key}:${item.state}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const out: string[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    const owner = subject(first.ownerSeat, first.role, reader);
    const targets = joinList(group.map(item => item.targetSeat === item.ownerSeat && item.state === 'active'
      ? '自己' : seatName(item.targetSeat, reader)));
    out.push(sentence(privateStateClause(first, owner, targets)));
  }
  return out;
}

export function summarizeIdentityAndAlignment(entries: readonly JournalEntry[], reader: JournalReader): string[] {
  const identities = eventsOf(entries, 'identity.changed');
  const alignments = eventsOf(entries, 'alignment.changed');
  const identityReceipts = eventsOf(entries, 'information.received').flatMap(item =>
    item.channel === 'setup' && item.actualMessage.type === 'identity' ? [item] : []);
  const seats = [...new Set([...identities.map(i => i.seat), ...alignments.map(a => a.seat)])];
  const out: string[] = [];
  for (const seat of seats) {
    const idChange = identities.findLast(item => item.seat === seat);
    const alignChange = alignments.findLast(item => item.seat === seat);
    const receipt = identityReceipts.findLast(item => item.recipientSeat === seat);
    const disguise = receipt && receipt.actualMessage.type === 'identity' && idChange && receipt.actualMessage.role !== idChange.after
      ? journalRoleName(receipt.actualMessage.role) : undefined;
    const informedNote = receipt ? (disguise ? `，收到的身份是${disguise}` : '，已获知新身份') : '';
    if (idChange) {
      const alignment = alignChange ? `，转为${factionName(alignChange.after)}阵营` : '';
      out.push(`${identityClause(idChange, reader)}${alignment}${informedNote}。`);
    } else if (alignChange) {
      out.push(`${seatName(seat, reader)}由${factionName(alignChange.before)}转为${factionName(alignChange.after)}${informedNote}。`);
    }
  }
  return out;
}
