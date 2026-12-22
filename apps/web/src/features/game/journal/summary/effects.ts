import type { JournalEntry } from '@ticktale/core';
import { journalRoleName } from '../journalRendering';
import {
  changedStatus, factionName, joinNames, seatName, sentence, subject, type JournalReader,
} from '../summaryText';
import { actorSubjectWithSource, eventsOf, type EventOf } from './shared';

export function summarizeEffectsAndStatuses(
  entries: readonly JournalEntry[],
  reader: JournalReader,
): string[] {
  const effects = eventsOf(entries, 'effect.changed');
  const statuses = eventsOf(entries, 'status.changed');
  const out: string[] = [];
  const handledStatusSeats = new Set<number>();

  // Group multi-target effects sharing the same source, role, kind, and state (e.g. Minstrel mass drunkenness).
  const groups = new Map<string, EventOf<'effect.changed'>[]>();
  for (const effect of effects) {
    const key = `${effect.sourceSeat}:${effect.role}:${effect.kind}:${effect.prevented ? 'prevented' : effect.state}`;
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
    const kindLabel = first.kind === 'drunk' ? '醉酒效果' : '毒';
    if (first.prevented) {
      out.push(`${joinNames(group.map(effect => effect.targetSeat), reader)}免于${first.kind === 'drunk' ? '醉酒' : '中毒'}。`);
      continue;
    }
    if (group.length === 1) {
      const target = first.targetSeat;
      const matchingStatus = statuses.find(s => s.seat === target);
      if (first.state === 'active' && matchingStatus) {
        const onlySameMaladyActivated =
          (first.kind === 'drunk' && !matchingStatus.before.drunk && matchingStatus.after.drunk && matchingStatus.before.poisoned === matchingStatus.after.poisoned && matchingStatus.before.alive === matchingStatus.after.alive) ||
          (first.kind === 'poisoned' && !matchingStatus.before.poisoned && matchingStatus.after.poisoned && matchingStatus.before.drunk === matchingStatus.after.drunk && matchingStatus.before.alive === matchingStatus.after.alive);
        if (onlySameMaladyActivated) handledStatusSeats.add(target);
      }
      if (first.state === 'ended' && matchingStatus) {
        const onlySameMaladyCleared =
          (first.kind === 'drunk' && matchingStatus.before.drunk && !matchingStatus.after.drunk && matchingStatus.before.poisoned === matchingStatus.after.poisoned && matchingStatus.before.alive === matchingStatus.after.alive) ||
          (first.kind === 'poisoned' && matchingStatus.before.poisoned && !matchingStatus.after.poisoned && matchingStatus.before.drunk === matchingStatus.after.drunk && matchingStatus.before.alive === matchingStatus.after.alive);
        if (onlySameMaladyCleared) {
          handledStatusSeats.add(target);
          const recovery = first.kind === 'drunk' ? '已醒酒' : '已解毒';
          out.push(first.sourceSeat === target ? `${sourceWho}${recovery}。`
            : `${sourceWho}对${seatName(target, reader)}的${kindLabel}已结束，${seatName(target, reader)}${recovery}。`);
          continue;
        }
      }
      if (first.key === 'village-idiot-extra' && first.state === 'active') {
        const grant = source?.type === 'action.started' && source.sourceRole !== first.role ? `${sourceWho}时，` : '';
        out.push(`${grant}说书人指定${seatName(target, reader)}持续醉酒。`);
      } else if (first.sourceSeat === target && first.state === 'active') {
        out.push(`${sourceWho}${first.kind === 'drunk' ? '醉酒' : '中毒'}了。`);
      } else out.push(`${sourceWho}对${seatName(target, reader)}的${kindLabel}${{ active: '已施加', suspended: '暂时失效', ended: '已结束' }[first.state]}。`);
    } else {
      const targets = group.map(item => item.targetSeat);
      for (const seat of targets) {
        const matchingStatus = statuses.find(s => s.seat === seat);
        if (!matchingStatus) continue;
        const simpleChange = matchingStatus.before.alive === matchingStatus.after.alive
          && (first.kind === 'drunk' ? matchingStatus.before.poisoned === matchingStatus.after.poisoned : matchingStatus.before.drunk === matchingStatus.after.drunk);
        if (simpleChange) handledStatusSeats.add(seat);
      }
      if (first.key === 'interaction.alchemist-organ-grinder' && first.state === 'active') {
        out.push(`炼金术士与街头风琴手的相克使${joinNames(targets, reader)}同时醉酒。`);
      } else if (first.state === 'active') {
        out.push(`${sourceWho}使${joinNames(targets, reader)}${first.kind === 'drunk' ? '醉酒' : '中毒'}。`);
      } else if (first.state === 'ended') {
        const recovered = targets.filter(seat => statuses.some(s => s.seat === seat && (first.kind === 'drunk' ? s.before.drunk && !s.after.drunk : s.before.poisoned && !s.after.poisoned)));
        const recoveryTail = recovered.length === targets.length
          ? `，${recovered.length > 2 ? '上述玩家' : joinNames(recovered, reader)}${first.kind === 'drunk' ? '已醒酒' : '已解毒'}`
          : recovered.length > 0
            ? `，其中${joinNames(recovered, reader)}${first.kind === 'drunk' ? '已醒酒' : '已解毒'}`
            : '';
        out.push(`${sourceWho}对${joinNames(targets, reader)}的${kindLabel}已结束${recoveryTail}。`);
      } else {
        out.push(`${sourceWho}对${joinNames(targets, reader)}的${kindLabel}暂时失效。`);
      }
    }
  }

  for (const statusEntry of entries) {
    if (statusEntry.event.type !== 'status.changed') continue;
    if (handledStatusSeats.has(statusEntry.event.seat)) continue;
    out.push(sentence(changedStatus(statusEntry.event, reader)));
  }
  return out;
}

export function summarizePrivateStates(entries: readonly JournalEntry[], reader: JournalReader): string[] {
  const states = eventsOf(entries, 'privateState.changed');
  if (!states.length) return [];
  const [ended, active] = states;
  if (states.length === 2 && ended?.key === 'master' && ended.state === 'ended'
    && active?.key === 'master' && active.state === 'active' && ended.ownerSeat === active.ownerSeat && ended.role === active.role) {
    const verb = ended.targetSeat === active.targetSeat ? '继续选择' : '改选';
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
    const targets = joinNames(group.map(item => item.targetSeat), reader);
    if (first.key === 'protection') {
      const label = first.role === 'devilsadvocate' ? '处决保护' : '保护';
      out.push(first.state === 'active'
        ? `${subject(first.ownerSeat, first.role, reader)}为${targets}施加了${label}。`
        : `${subject(first.ownerSeat, first.role, reader)}对${targets}的${label}已结束。`);
    } else {
      out.push(`${targets}${first.state === 'active' ? '成为' : '不再是'}${subject(first.ownerSeat, first.role, reader)}的主人。`);
    }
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
    const informedNote = receipt
      ? (disguise ? `，认知身份为${disguise}` : '，已获知新身份')
      : '';
    if (idChange && alignChange) {
      out.push(`${seatName(seat, reader)}由${journalRoleName(idChange.before)}变为${journalRoleName(idChange.after)}（阵营转为${factionName(alignChange.after)}${informedNote}）。`);
    } else if (idChange) {
      out.push(`${seatName(seat, reader)}由${journalRoleName(idChange.before)}变为${journalRoleName(idChange.after)}${informedNote ? `（${informedNote.slice(1)}）` : ''}。`);
    } else if (alignChange) {
      out.push(`${seatName(seat, reader)}由${factionName(alignChange.before)}转为${factionName(alignChange.after)}${informedNote}。`);
    }
  }
  return out;
}
