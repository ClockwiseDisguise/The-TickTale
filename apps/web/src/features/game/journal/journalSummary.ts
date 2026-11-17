import type { JournalCategory, JournalEntry, JournalEvent } from '@ticktale/core';
import { journalRoleName } from './journalRendering';
import { choiceText, compactEntry, informationText, sentence, subject, type JournalReader } from './summaryText';

export interface JournalSummary {
  id: string;
  entries: JournalEntry[];
  text: string;
  categories: JournalCategory[];
}

type EventOf<T extends JournalEvent['type']> = Extract<JournalEvent, { type: T }>;

function selectedMessageTargets(choice: EventOf<'choice.made'> | undefined, message: EventOf<'information.received'>['actualMessage']): boolean {
  if (!choice || !('seats' in choice.selection)) return false;
  const targets = 'players' in message ? message.players.map(player => player.seat) : 'player' in message ? [message.player.seat] : [];
  return targets.length > 0 && [...targets].sort().join(',') === [...choice.selection.seats].sort().join(',');
}

function eventOf<T extends JournalEvent['type']>(entries: readonly JournalEntry[], type: T): EventOf<T> | undefined {
  return entries.find(entry => entry.event.type === type)?.event as EventOf<T> | undefined;
}

function historicalMalady(entries: readonly JournalEntry[], seat: number | undefined, seq: number): string | undefined {
  if (seat === undefined) return;
  const changes = entries.filter((entry): entry is JournalEntry & { event: EventOf<'status.changed'> } =>
    entry.event.type === 'status.changed' && entry.event.seat === seat).sort((a, b) => a.seq - b.seq);
  const previous = changes.findLast(entry => entry.seq <= seq);
  const status = previous?.event.after ?? changes[0]?.event.before;
  if (!status) return;
  if (status.drunk && status.poisoned) return '既醉酒又中毒';
  if (status.drunk) return '醉酒';
  if (status.poisoned) return '中毒';
}

function receivedSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string | undefined {
  const receipt = eventOf(entries, 'information.received');
  if (!receipt) return;
  const receipts = entries.filter(entry => entry.event.type === 'information.received');
  if (receipts.length > 1) return entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed' || entry.event.type === 'information.received').map(entry => compactEntry(entry, reader)).join('');
  const receiptEntry = entries.find(entry => entry.event === receipt)!;
  const choice = eventOf(entries, 'choice.made');
  const start = eventOf(entries, 'action.started');
  const result = eventOf(entries, 'action.resolved');
  const owner = receipt.recipientSeat;
  const sameOwner = receiptEntry.actorSeat === undefined || receiptEntry.actorSeat === owner;
  const choices = entries.filter(entry => entry.event.type === 'choice.made');
  const matchingChoice = choices.length === 1 && choice?.chooserSeat === owner && (!receipt.displayRole || choice.displayRole === receipt.displayRole) ? choice : undefined;
  const message = receipt.actualMessage;
  if (message.type === 'identity' || message.type === 'evilRecognition' || message.type === 'demonBluffs') return compactEntry(receiptEntry, reader);
  const displayRole = receipt.displayRole;
  let who = subject(owner, displayRole, reader);
  const simulated = start?.mode === 'simulated' && sameOwner;
  if (simulated && reader.selfSeat !== owner) who = `${owner}号${start.sourceRole ? journalRoleName(start.sourceRole) : '玩家'}以${journalRoleName(start.role)}身份`;
  let prefix = matchingChoice ? choiceText(matchingChoice, reader) : who;
  if (simulated && matchingChoice && reader.selfSeat !== owner) {
    prefix = prefix.replace(subject(owner, matchingChoice.displayRole, reader), who);
  }
  const actual = informationText(message, owner);
  const sameTargets = selectedMessageTargets(matchingChoice, message);
  const learned = message.type === 'demonAmongTwo' && sameTargets ? `他们之中${message.yes ? '有' : '没有'}恶魔`
    : message.type === 'playerRole' && sameTargets ? `${message.player.seat === owner ? '自己' : '对方'}是${journalRoleName(message.role)}` : actual;
  let normal = `${prefix}${matchingChoice ? '，' : ''}得知，${learned}。`;
  if (message.type === 'playerRole' && journalRoleName(displayRole ?? '') === '祖母') {
    normal = `${who}得知，孙子是${message.player.seat}号，角色是${journalRoleName(message.role)}。`;
  }
  // A receipt sent to a different seat has no relationship to the actor's reference result.
  if (!sameOwner || reader.selfSeat === owner) return normal.replace('，得知，', '，得知');
  const reference = result?.referenceMessage;
  const malady = historicalMalady(history, owner, receiptEntry.seq);
  const impaired = simulated || !!malady || result?.outcome === 'ineffective';
  if (!reference) return malady ? `${who}当时${malady}。${normal}` : normal;
  const expected = informationText(reference, owner);
  const same = expected === actual;
  const expectedLabel = selectedMessageTargets(matchingChoice, reference) && reference.type === 'demonAmongTwo' ? reference.yes ? '有恶魔' : '没有恶魔' : expected;
  const actualLabel = sameTargets && message.type === 'demonAmongTwo' ? message.yes ? '有恶魔' : '没有恶魔' : actual;
  if (!impaired && same) return normal.replace('，得知，', '，得知');
  const reason = simulated ? '此次模拟行动' : malady ? `当时${owner}号${malady}` : impaired ? '本次能力失效' : '';
  if (same) return `${sentence(prefix)}${reason}，仍按${simulated ? '参考' : '原'}结果告知「${actualLabel}」。`;
  return `${prefix}，${simulated ? '参考结果是' : '本应得知'}「${expectedLabel}」。${reason ? `${reason}，` : ''}实际告知「${actualLabel}」。`;
}

function actionSummary(entries: JournalEntry[], history: readonly JournalEntry[], reader: JournalReader): string {
  const receipt = receivedSummary(entries, history, reader);
  const start = eventOf(entries, 'action.started');
  const result = eventOf(entries, 'action.resolved');
  const choice = eventOf(entries, 'choice.made') ?? eventOf(entries, 'choice.passed');
  const choices = entries.filter(entry => entry.event.type === 'choice.made' || entry.event.type === 'choice.passed');
  const grimoire = entries.filter(entry => entry.event.type === 'grimoire.display');
  const parts: string[] = [];
  if (receipt) parts.push(receipt);
  else if (grimoire.length) {
    const opened = grimoire.find(entry => entry.event.type === 'grimoire.display' && entry.event.state === 'opened');
    const authorized = eventOf(grimoire, 'grimoire.display');
    const ended = grimoire.at(-1)?.event;
    parts.push(!opened && authorized?.state === 'authorized' && ended?.type === 'grimoire.display' && ended.state === 'ended'
      ? `${subject(authorized.recipientSeat, undefined, reader)}获准查看魔典，本次未打开。`
      : compactEntry(opened ?? grimoire.at(-1)!, reader));
  } else if (choice) {
    const selectedTarget = choice.type === 'choice.made' && 'seats' in choice.selection && choice.selection.seats.length === 1 ? choice.selection.seats[0] : undefined;
    const confirmedChoice = result?.outcome === 'effective' && selectedTarget !== undefined && entries.some(entry =>
      (entry.event.type === 'privateState.changed' && entry.event.state === 'active' && entry.event.targetSeat === selectedTarget) ||
      (entry.event.type === 'effect.changed' && entry.event.state === 'active' && entry.event.targetSeat === selectedTarget));
    if (!confirmedChoice) parts.push(...choices.map(entry => compactEntry(entry, reader)));
  }

  // Keep every independent consequence. Start/confirmation/reference details live in the disclosure.
  const consequences = entries.filter(entry => ['death.resolved', 'effect.changed', 'status.changed', 'privateState.changed', 'identity.changed', 'setup.applied', 'rule.applied'].includes(entry.event.type));
  for (const entry of consequences) {
    if (entry.event.type === 'rule.applied' && entry.event.rule === 'abilityConsumed' && result) continue;
    parts.push(compactEntry(entry, reader));
  }
  for (const entry of entries) {
    if (entry.event.type !== 'life.changed') continue;
    const life = entry.event;
    if (!life.alive && entries.some(other => other.event.type === 'death.resolved' && other.event.seat === life.seat && other.event.outcome === 'killed')) continue;
    parts.push(compactEntry(entry, reader));
  }
  if (!receipt && result && !grimoire.length) {
    const concrete = consequences.some(entry => entry.event.type !== 'status.changed');
    if (!concrete || result.outcome === 'ineffective' || result.outcome === 'scheduled') {
      const resultEntry = entries.find(entry => entry.event === result)!;
      let text = compactEntry(resultEntry, reader);
      const malady = historicalMalady(history, resultEntry.actorSeat, resultEntry.seq);
      if (malady) text = text.replace('（醉酒或中毒）', `（当时${malady}）`);
      parts.push(text);
    }
  }
  if (!parts.length) {
    const informative = entries.filter(entry => entry.event.type !== 'action.started');
    if (informative.length) parts.push(...informative.map(entry => compactEntry(entry, reader)));
    else if (start) parts.push(compactEntry(entries[0]!, reader));
  }
  return [...new Set(parts)].join('');
}

function ownerOf(entry: JournalEntry): number | undefined {
  const event = entry.event;
  if (event.type === 'information.received' || event.type === 'grimoire.display') return event.recipientSeat;
  if (event.type === 'choice.made' || event.type === 'choice.passed') return event.chooserSeat;
  return entry.actorSeat;
}

function actionKey(entry: JournalEntry, reader: JournalReader, actor?: number): string | undefined {
  if (!entry.actionId || entry.audience.kind === 'public') return;
  const event = entry.event;
  if (event.type === 'information.received' && event.channel === 'setup') return;
  const personal = reader.selfSeat !== undefined && !reader.storyteller && ownerOf(entry) === reader.selfSeat;
  const scope = entry.audience.kind === 'seat'
    ? `seat${ownerOf(entry)}` : personal ? 'truth' : 'action';
  // A storyteller can correlate the actor's receipt with the mechanism, while other recipients stay separate.
  const audience = !personal && entry.audience.kind === 'seat' && ownerOf(entry) === (entry.actorSeat ?? actor) ? 'action' : scope;
  return `${entry.day}:${entry.phase}:${entry.actionId}:${audience}`;
}

function makeRow(entries: JournalEntry[], text: string): JournalSummary {
  return { id: entries[0]!.id, entries, text, categories: [...new Set(entries.map(entry => entry.category))] };
}

function combinePublic(rows: JournalSummary[]): JournalSummary[] {
  const combined: JournalSummary[] = [];
  for (const row of rows) {
    const previous = combined.at(-1);
    const current = row.entries[0]!;
    const prior = previous?.entries.at(-1);
    const event = current.event;
    if (!previous || !prior || current.day !== prior.day || current.phase !== prior.phase) {
      combined.push(row);
      continue;
    }
    let text: string | undefined;
    if (event.type === 'vote.settled' && prior.event.type === 'vote.cast' && prior.event.nominee === event.nominee) {
      const nomination = combined.at(-2);
      const nominationEntry = nomination?.entries[0];
      if (nominationEntry?.event.type === 'nomination.made' && nominationEntry.day === current.day && nominationEntry.phase === current.phase &&
        nominationEntry.event.nominator === event.nominator && nominationEntry.event.nominee === event.nominee) {
        combined.pop();
        combined[combined.length - 1] = makeRow([...nomination!.entries, ...previous.entries, ...row.entries], row.text);
        continue;
      }
      text = row.text;
    }
    if (event.type === 'vote.settled' && prior.event.type === 'nomination.made' && prior.event.nominee === event.nominee && prior.event.nominator === event.nominator) text = row.text;
    if (event.type === 'declaration.resolved' && prior.event.type === 'public.claim' && prior.event.claim.type === 'slayer'
      && prior.event.claim.intentId === event.intentId && prior.event.seat === event.actor && prior.event.claim.target === event.target) {
      text = `${previous.text}${event.died ? `${event.target}号死亡。` : '什么也没发生。'}`;
    }
    if (event.type === 'life.announced' && !event.alive &&
      ((prior.event.type === 'execution.resolved' && prior.event.died && prior.event.seat === event.seat) ||
       (prior.event.type === 'declaration.resolved' && prior.event.died && prior.event.target === event.seat))) text = previous.text;
    if (text !== undefined) combined[combined.length - 1] = makeRow([...previous.entries, ...row.entries], text);
    else combined.push(row);
  }
  return combined;
}

/** Input order is delivery order. Correlation never changes or sorts the authoritative journal. */
export function summarizeJournal(entries: readonly JournalEntry[], reader: JournalReader = {}, history = entries): JournalSummary[] {
  const actors = new Map<string, number>();
  for (const entry of entries) {
    if (entry.actionId && entry.actorSeat !== undefined && entry.event.type === 'action.started') actors.set(entry.actionId, entry.actorSeat);
  }
  let segment = 0;
  const displays = new Map<string, string>();
  const keys = entries.map(entry => {
    if (entry.audience.kind === 'public') segment++;
    if (entry.event.type === 'grimoire.display' && !entry.actionId) {
      const displayScope = `${segment}:${entry.day}:${entry.phase}:${entry.event.recipientSeat}`;
      const key = entry.event.state === 'authorized' ? entry.id : displays.get(displayScope) ?? entry.id;
      displays.set(displayScope, key);
      if (entry.event.state === 'ended') displays.delete(displayScope);
      return `grimoire:${key}`;
    }
    const key = actionKey(entry, reader, entry.actionId ? actors.get(entry.actionId) : undefined);
    return key ? `${segment}:${key}` : undefined;
  });
  const groups = new Map<string, JournalEntry[]>();
  for (const [index, entry] of entries.entries()) {
    const key = keys[index];
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const rows: JournalSummary[] = [];
  const emitted = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const key = keys[index];
    if (key) {
      if (emitted.has(key)) continue;
      emitted.add(key);
      const group = groups.get(key)!;
      rows.push(makeRow(group, actionSummary(group, history, entry.audience.kind === 'truth' ? { storyteller: reader.storyteller } : reader)));
    } else rows.push(makeRow([entry], compactEntry(entry, reader)));
  }
  return combinePublic(rows);
}
