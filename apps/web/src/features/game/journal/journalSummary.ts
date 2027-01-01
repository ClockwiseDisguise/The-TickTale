import type { JournalEntry } from '@ticktale/core';
import { GAME_COPY } from '../text/gameCopy';
import { journalReaders, rolesAt } from './journalOpening';
import { groupChoiceClause } from '@ticktale/characters/journal-text';
import { compactEntry, joinNames, seatName, type JournalReader } from './summaryText';
import { eventsOf, isSystemEntry, makeRow, ownerOf, type JournalSummary } from './summary/shared';
import { actionSummary } from './summary/action/actionSummary';
import { foldActionOutcomes, foldProtectionRows } from './summary/folds';
import { combineAdjacentRows } from './summary/adjacent';

export type { JournalSummary } from './summary/shared';

/**
 * In the final review a death and the public announcement of that same death
 * describe one transition. A revival or a new phase starts a new sequence.
 * Never look outside the authorized entries, or rewrite the original journal.
 */
function storytellerEntries(entries: readonly JournalEntry[], settlement: boolean) {
  const removed = new Set<string>();
  const changes = new Map<number, JournalEntry[]>();
  const takeovers = new Map<number, string>();
  const trials = new Set<number>();
  const executionAtDeath = new Map<string, JournalEntry>();
  let phase = '';
  for (const entry of entries) {
    const period = entry.phase + entry.day;
    if (period !== phase) { changes.clear(); phase = period; }
    const event = entry.event;
    if (event.type === 'identity.changed' || event.type === 'status.changed' || event.type === 'life.changed')
      takeovers.delete(event.seat);
    // The link interception already explains the extra day. Repeated win
    // evaluations are internal checks, including the check at the verdict.
    if (event.type === 'interaction.applied' && event.stage === 'winCondition') {
      if (event.ruleId === 'lleech-mastermind') removed.add(entry.id);
      if (event.ruleId === 'al-hadikhia-mastermind') {
        if (trials.has(entry.day)) removed.add(entry.id);
        trials.add(entry.day);
      }
    }
    if (event.type === 'interaction.applied' && event.stage === 'winCondition' && entry.actorSeat !== undefined
      && (event.ruleId === 'preacher-summoner' || event.ruleId === 'summoner-courtier')) {
      if (takeovers.get(entry.actorSeat) === event.ruleId) removed.add(entry.id);
      takeovers.set(entry.actorSeat, event.ruleId);
      continue;
    }
    if (event.type === 'rule.applied' && event.rule === 'system-information-requested'
      || settlement && event.type === 'ruling.made' && event.rule === 'freeform' && event.abilityKey === 'decision' && event.answer === true
      || settlement && event.type === 'privateState.changed' && event.state === 'ended' && event.key === 'protection') {
      removed.add(entry.id);
      continue;
    }
    if (event.type !== 'life.changed' && event.type !== 'life.announced' && event.type !== 'death.resolved' && event.type !== 'execution.resolved') continue;
    if ('alive' in event && event.alive) { changes.delete(event.seat); continue; }
    if (event.type === 'death.resolved' && event.outcome !== 'killed' || event.type === 'execution.resolved' && !event.died) continue;
    const records = changes.get(event.seat) ?? [];
    records.push(entry);
    changes.set(event.seat, records);
    const death = records.find(item => item.event.type === 'death.resolved');
    const execution = records.find(item => item.event.type === 'execution.resolved');
    // Reactions can finish before the death that triggered them. Keep each
    // resolved death at its own life transition, even when the chain unwinds in reverse.
    if (!execution && death && records[0]?.event.type === 'life.changed') {
      executionAtDeath.set(records[0].id, death);
      removed.add(death.id);
    }
    // Execution results arrive after death triggers have settled. Anchor their
    // summary to the original death, before any resulting chain, for this life only.
    if (execution && records[0] !== execution) {
      const first = records[0]!;
      if (first.event.type !== 'death.resolved' || first.event.tags.includes('execution') && !first.event.bypassedPreventions?.length) {
        executionAtDeath.set(first.id, execution);
        removed.add(execution.id);
      }
    }
    if (death || execution) for (const item of records) {
      if (item.event.type === 'life.changed' || item.event.type === 'life.announced'
        || execution && item.event.type === 'death.resolved' && item.event.tags.includes('execution') && !item.event.bypassedPreventions?.length)
        removed.add(item.id);
    }
  }
  return entries.flatMap(item => executionAtDeath.get(item.id) ?? (removed.has(item.id) ? [] : [item]));
}

/** Presentation only. Page offsets and player-visible sequence numbers stay in delivery order. */
function timeline(entries: readonly JournalEntry[], reader: JournalReader): JournalEntry[] {
  if (reader.storyteller) return [...entries].sort((a, b) => a.seq - b.seq);
  // A private receipt can reach its player before the public phase transition.
  // Move only the phase boundary, never infer the order of other private events.
  const boundary = (entry: JournalEntry) => entry.event.type === 'phase.changed'
    && (entry.event.stage === 'dawn' || entry.event.stage === 'dusk');
  const rows = [...entries];
  let first = 0;
  for (let i = 0; i < rows.length; ++i) {
    const entry = rows[i]!;
    if (entry.day !== rows[first]!.day || entry.phase !== rows[first]!.phase) first = i;
    if (i > first && boundary(entry)) {
      rows.splice(i, 1);
      rows.splice(first, 0, entry);
    }
  }
  return rows;
}

export function summarizeJournal(entries: readonly JournalEntry[], reader: JournalReader = {}, history = entries): JournalSummary[] {
  // Older implicit deliveries kept their causal ID only in the presentation.
  const correlate = (entry: JournalEntry): JournalEntry => !entry.actionId && entry.presentation
    ? { ...entry, actionId: entry.presentation.actionId } : entry;
  // Project the history as well as the current page before looking up an action or a former identity.
  const visibleToReader = ({ audience }: JournalEntry) => reader.storyteller || audience.kind === 'public'
    || audience.kind === 'seat' && audience.seat === reader.selfSeat;
  const project = (items: readonly JournalEntry[]) => {
    const ids = new Set<string>();
    return items.filter(item => {
      if (!visibleToReader(item) || ids.has(item.id)) return false;
      ids.add(item.id);
      return true;
    });
  };
  const sameHistory = history === entries;
  entries = timeline(project(entries), reader);
  history = sameHistory ? entries : project(history);
  const announcedDeaths = new Set(history.flatMap(({ audience, event, day, phase }) =>
    audience.kind === 'public' && phase === 'night' && event.type === 'life.announced' && !event.alive && event.atDawn === false ? [day + 1] : []));
  if (reader.storyteller) entries = storytellerEntries(entries, !!reader.settlement);
  entries = entries.map(correlate);
  history = sameHistory ? entries : timeline(history, reader).map(correlate);
  // Opening identities are sent once per seat before the first night begins.
  // Keep subsequent changes (including changes during night one) as distinct receipts.
  const openingIdentities = new Set<string>();
  if (reader.storyteller) {
    const seenSeats = new Set<number>();
    const hasGameStart = history.some(entry => entry.event.type === 'game.started');
    for (const entry of history) {
      if (entry.day > 0 || entry.event.type === 'phase.changed'
        || (entry.event.type === 'choice.made' && entry.event.choiceOperation === 'assign')
        || ((!hasGameStart || openingIdentities.size > 0) && (entry.event.type === 'action.started' || entry.event.type === 'identity.changed'))) break;
      if (!entry.actionId && entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity') {
        if (seenSeats.has(entry.event.recipientSeat)) break;
        seenSeats.add(entry.event.recipientSeat);
        openingIdentities.add(entry.id);
      }
    }
  }

  const actors = new Map<string, number>();
  const mutationActions = new Set<string>();
  const actionAbilities = new Map<string, { role: string; abilityKey: string; failed?: boolean }>();
  const recognitionActions = new Set<string>();
  const mutualRecognitionActions = new Set<string>();
  const systemActions = new Set<string>();
  const demonRecipients = new Map<string, number>();
  const bluffRecipients = new Map<string, number>();
  const redHerringSetups = new Map<string, JournalEntry>();
  for (const entry of entries) {
    if (entry.actionId && entry.event.type === 'setup.applied' && entry.event.rule === 'redHerring'
      && !redHerringSetups.has(entry.actionId)) redHerringSetups.set(entry.actionId, entry);
  }
  for (const entry of history) {
    if (!entry.actionId) continue;
    if (entry.event.type === 'action.started' && entry.event.system) systemActions.add(entry.actionId);
    if (reader.storyteller && entry.event.type === 'action.started' && ['plagueDoctorGrant', 'deferredMarionette'].includes(entry.event.abilityKey))
      mutationActions.add(entry.actionId);
    if (reader.storyteller && (entry.event.type === 'action.started' || entry.event.type === 'choice.made')
      && ['engineer', 'pithag'].includes(entry.event.type === 'action.started' ? entry.event.role : entry.event.displayRole))
      mutationActions.add(entry.actionId);
    if (entry.actorSeat !== undefined && (entry.event.type === 'action.started' || !actors.has(entry.actionId)
      && ['choice.made', 'choice.passed', 'ruling.made', 'action.resolved'].includes(entry.event.type))) actors.set(entry.actionId, entry.actorSeat);
    if ('abilityKey' in entry.event && 'role' in entry.event) {
      const current = actionAbilities.get(entry.actionId);
      const failed = current?.failed || ('outcome' in entry.event && entry.event.outcome === 'ineffective');
      actionAbilities.set(entry.actionId, { ...(current ?? { role: entry.event.role, abilityKey: entry.event.abilityKey }),
        ...(entry.event.type === 'action.started' ? { role: entry.event.role, abilityKey: entry.event.abilityKey } : {}), failed });
    }
    if (entry.event.type === 'information.received' && ['evilRecognition', 'teamRecognition', 'demonBluffs'].includes(entry.event.actualMessage.type)) {
      recognitionActions.add(entry.actionId);
      const { actualMessage, recipientSeat } = entry.event;
      if (actualMessage.type === 'teamRecognition') systemActions.add(entry.actionId);
      if (actualMessage.type === 'teamRecognition' && actualMessage.audience === 'demon')
        demonRecipients.set(entry.actionId, recipientSeat);
      if (actualMessage.type === 'demonBluffs') bluffRecipients.set(entry.actionId, recipientSeat);
      if (entry.event.actualMessage.type !== 'demonBluffs') mutualRecognitionActions.add(entry.actionId);
    }
  }

  let segment = 0;
  const demonBatches = new Map<string, string>();
  const displays = new Map<string, string>();
  const keys = entries.map(entry => {
    if (entry.audience.kind === 'public') segment++;
    if (reader.storyteller && entry.event.type === 'group-choice.resolved' && entry.event.visibility === 'sealed' && entry.actionId) {
      const action = actionAbilities.get(entry.actionId);
      if (action?.abilityKey === 'caretaking' || action && ['fangshi', 'dagengren', 'niangjiushi'].includes(action.role))
        return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
    }
    if (entry.event.type === 'group-choice.resolved' && (reader.storyteller || entry.event.visibility === 'public'))
      return `public-group:${entry.day}:${entry.phase}:${entry.event.groupId}`;
    if (openingIdentities.has(entry.id)) return 'opening-identities';

    if (entry.event.type === 'setup.applied' && entry.event.rule === 'redHerring') return `redHerring:${entry.id}`;

    const redHerring = entry.actionId ? redHerringSetups.get(entry.actionId) : undefined;
    if (redHerring && entry.seq < redHerring.seq && ['action.started', 'ruling.made'].includes(entry.event.type)
      && !entries.some(item => item.audience.kind === 'public' && item.seq > entry.seq && item.seq < redHerring.seq)) {
      // The opening controls belong to the prerequisite, so the completed
      // divination is anchored at the player's later choice rather than its start.
      return `redHerring:${redHerring.id}`;
    }

    if (entry.actionId && entry.audience.kind !== 'public') {
      const meta = actionAbilities.get(entry.actionId);
      const personal = reader.selfSeat !== undefined && !reader.storyteller && ownerOf(entry) === reader.selfSeat;

      // A live host has the authorized deliveries before action.started is committed.
      // Use the recipient to attach only the Demon's bluffs to this recognition.
      if (reader.storyteller && !meta && !mutualRecognitionActions.has(entry.actionId) && bluffRecipients.has(entry.actionId)) {
        const batch = demonBatches.get(`team:${segment}:${entry.day}:${entry.phase}:${bluffRecipients.get(entry.actionId)}`);
        if (batch) return batch;
      }
      if (systemActions.has(entry.actionId)) {
        // The engine delivers each side and bluffs separately. Correlate only delivered
        // receipts within the same trigger and public timeline segment.
        if (reader.storyteller && recognitionActions.has(entry.actionId)) {
          const scope = `team:${segment}:${entry.day}:${entry.phase}`;
          if (mutualRecognitionActions.has(entry.actionId)) {
            const key = `${scope}:${meta?.abilityKey}`;
            const demon = demonRecipients.get(entry.actionId);
            if (demon !== undefined) demonBatches.set(`${scope}:${demon}`, key);
            return key;
          }
          const batch = demonBatches.get(`${scope}:${bluffRecipients.get(entry.actionId)}`);
          if (batch) return batch;
        }
        return `system-information:${segment}:${entry.actionId}`;
      }

      // Group Evil Recognition & Demon Bluffs (including Lunatic false setup) cleanly per viewer perspective:
      const isRecognition = ((meta?.abilityKey === 'recognition' || meta?.abilityKey.startsWith('recognition:')) && !meta.failed) || recognitionActions.has(entry.actionId);
      if (isRecognition && (
        ['action.started', 'action.resolved', 'ruling.made'].includes(entry.event.type) ||
        (entry.event.type === 'information.received' && ['evilRecognition', 'teamRecognition', 'demonBluffs', 'alignmentPlayers'].includes(entry.event.actualMessage.type))
      )) {
        const bluffOnlyAction = recognitionActions.has(entry.actionId) && !mutualRecognitionActions.has(entry.actionId);
        if (!personal && meta?.role !== 'lunatic' && !bluffOnlyAction) {
          return `recognition:${segment}:${entry.day}:${entry.phase}`;
        }
        return personal ? `recognition:${segment}:${entry.actionId}:seat${reader.selfSeat}` : `recognition:${segment}:${entry.actionId}`;
      }

      // Group Cerenovus madness target notice & Exorcist Demon notice into the Storyteller's action summary:
      if (!personal && entry.event.type === 'information.received' && (
        (mutationActions.has(entry.actionId) && entry.event.actualMessage.type === 'identity') ||
        (meta?.abilityKey === 'madness' && entry.event.actualMessage.type === 'madness') ||
        (meta?.abilityKey === 'exorcise' && !meta.failed && entry.event.actualMessage.type === 'playerRole')
      )) {
        return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
      }

      if (!(entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity')) {
        if (reader.selfSeat === undefined || reader.storyteller) return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:action`;
        const actor = actors.get(entry.actionId);
        const scope = entry.audience.kind === 'seat' ? `seat${ownerOf(entry)}` : personal ? 'truth' : 'action';
        const audience = !personal && entry.audience.kind === 'seat' && ownerOf(entry) === (entry.actorSeat ?? actor) ? 'action' : scope;
        return `${segment}:${entry.day}:${entry.phase}:${entry.actionId}:${audience}`;
      }
    }

    if (entry.event.type === 'grimoire.display' && !entry.actionId) {
      const displayScope = `${segment}:${entry.day}:${entry.phase}:${entry.event.recipientSeat}`;
      const key = entry.event.state === 'authorized' ? entry.id : displays.get(displayScope) ?? entry.id;
      displays.set(displayScope, key);
      if (entry.event.state === 'ended') displays.delete(displayScope);
      return `grimoire:${key}`;
    }
    return undefined;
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
  const readerAt = journalReaders(history, reader);
  const preparation = ({ event }: JournalEntry) => event.type === 'action.started'
    || event.type === 'ruling.made' && event.rule === 'freeform' && event.answer === true;
  for (const [index, entry] of entries.entries()) {
    const reader = readerAt(entry.seq);
    const key = keys[index];
    if (key) {
      if (emitted.has(key)) continue;
      const group = groups.get(key)!;
      // Confirmation can precede a nested interception or identity change.
      // Anchor the outcome at the first substantive event in its group.
      if (reader.storyteller && preparation(entry)) {
        const firstFact = group.find(item => !preparation(item));
        if (firstFact && entries.some(item => item.seq > entry.seq && item.seq < firstFact.seq && item.actionId !== entry.actionId
          && (['life.changed', 'identity.changed', 'status.changed', 'effect.changed'].includes(item.event.type)
            || item.event.type === 'rule.applied' && item.event.rule === 'nightInterrupted'))) continue;
      }
      emitted.add(key);
      const effectiveReader = entry.audience.kind === 'truth' || key.startsWith('recognition:') && !key.includes(':seat')
        ? { ...reader, selfSeat: undefined }
        : reader;
      if (reader.storyteller && group.some(item => item.event.type === 'ruling.made')
        && group.every(({event}) => event.type === 'action.started' || event.type === 'action.resolved' && event.outcome === 'effective'
          || event.type === 'ruling.made' && event.rule === 'freeform' && event.abilityKey === 'decision' && event.answer === true)) continue;
      if (key.startsWith('public-group:')) {
        const choices = eventsOf(group, 'group-choice.resolved');
        const answers = choices.filter(item => item.value !== undefined);
        const complete = choices.length === reader.seatCount && new Set(choices.map(item => item.seat)).size === choices.length;
        if (choices.length > 1 && answers.length && answers.every(item => item.value === 'join' || item.value === 'decline')) {
          const seats = (value?: string) => choices.filter(item => item.value === value).map(item => item.seat).sort((a, b) => a - b);
          const joined = seats('join'), declined = seats('decline'), missing = seats();
          const parts: string[] = [];
          if (complete && missing.length > answers.length) {
            if (joined.length) parts.push(joinNames(joined, reader) + '同意加入教派');
            if (declined.length) parts.push(joinNames(declined, reader) + '拒绝加入教派');
            parts.push('其余玩家未作答');
          } else {
            if (missing.length) parts.push(joinNames(missing, reader) + '未作答');
            const majorityJoined = joined.length >= declined.length;
            const [few, most] = majorityJoined ? [declined, joined] : [joined, declined];
            if (few.length) parts.push(joinNames(few, reader) + (majorityJoined ? '拒绝加入教派' : '同意加入教派'));
            const others = !complete ? joinNames(most, reader) : parts.length ? '其余玩家' : '所有玩家';
            parts.push(others + (most.length > 1 ? '均' : '') + (majorityJoined ? '同意' : '拒绝') + (few.length ? '' : '加入教派'));
          }
          rows.push(makeRow(group, parts.join('，') + '。'));
          continue;
        }
        const parts = answers.map(item => groupChoiceClause(item, seat => seat === reader.selfSeat ? '你' : seatName(seat, reader)));
        const missing = choices.filter(item => item.value === undefined).map(item => item.seat);
        if (missing.length) parts.push(joinNames(missing, reader) + '未作答');
        rows.push(makeRow(group, parts.join('，') + '。'));
        continue;
      }
      rows.push(makeRow(group, key === 'opening-identities'
        ? GAME_COPY.journal.initialIdentitiesDealt
        : actionSummary(group, history, effectiveReader)));
    } else {
      const alreadyAnnounced = entry.event.type === 'phase.changed' && entry.event.stage === 'dawn' && announcedDeaths.has(entry.day);
      rows.push(makeRow([entry], alreadyAnnounced ? '天亮了，昨夜没有其他人死亡。'
        : isSystemEntry(entry) ? actionSummary([entry], history, reader) : compactEntry(entry, reader)));
    }
  }
  const visible = rows.filter(row => row.text.trim());
  const combined = combineAdjacentRows(reader.storyteller ? foldProtectionRows(foldActionOutcomes(visible)) : visible, readerAt, history);
  if (reader.storyteller) {
    const start = history.find(item => item.event.type === 'game.started');
    // Only opening composition changes precede the start. Keep identity choices
    // and later role changes at their actual point in the game.
    if (start && combined.some(row => row.id === start.id)) {
      const adjustments = combined.filter(row => row.entries.some(({ day, phase, event }) =>
        day === start.day && phase === start.phase && event.type === 'setup.applied'
        && (event.rule === 'outsiderDelta' || event.countDelta !== undefined)));
      if (adjustments.length) {
        for (const row of adjustments) combined.splice(combined.indexOf(row), 1);
        combined.splice(combined.findIndex(row => row.id === start.id), 0, ...adjustments);
      }
    }
    const anchor = openingIdentities.values().next().value ?? start?.id;
    const index = combined.findIndex(row => row.id === anchor);
    if (index >= 0) {
      const opening = combined[index]!.entries[0]!;
      const roles = rolesAt(history, reader, opening.seq);
      if ([...roles.values()].some(role => role.toLowerCase() === 'vortox')) {
        combined.splice(index + 1, 0, {
          id: opening.id + ':vortox', entries: [start ?? opening], categories: ['process'],
          text: '涡流在场，镇民获得的信息均为错误信息。',
        });
      }
    }
    // Reuse the same historical identities that supplied the role labels, including past occupants.
    for (const row of combined) row.seatRoles = readerAt(row.entries[0]!.seq).eventRoles;
  }
  return combined;
}
