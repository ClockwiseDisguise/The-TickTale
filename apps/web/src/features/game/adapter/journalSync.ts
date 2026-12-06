import { isHumanStoryteller } from '../../../shared/roomIdentity';
import type { JournalEntry } from '@ticktale/core';
import type { JournalPageDto, SnapshotDto } from '@ticktale/protocol';
import { JOURNAL_PAGE_SIZE } from '@ticktale/protocol';

export interface JournalView {
  entries: JournalEntry[];
  epoch: string;
  loading?: boolean;
  error?: string;
  hasEarlier?: boolean;
  loadingEarlier?: boolean;
}

type ReadPage = (afterOffset: number, epoch: string) => Promise<JournalPageDto>;

export function createJournalSync(accountId: string, readPage: ReadPage, isConnected: () => boolean, publish: () => void) {
  // Cursor counts delivered entries; raw chronological seq can arrive out of order.
  let journalEntries: JournalEntry[] = [];
  const journalSeen = new Set<string>();
  const rows = new Map<number, JournalEntry>();
  let journalOffset = 0;
  let historyOffset = 0;
  let windowInitialized = false;
  let historyTarget: number | undefined;
  let historyPages = 0;
  let historyRead: { start: number; cursor: number; end: number } | undefined;
  let journalHead = 0;
  let journalEpoch = '';
  let journalDirty = false;
  let journalError: string | undefined;
  let journalPulling = false;
  let journalRetry: ReturnType<typeof setTimeout> | undefined;
  let journalBackoff = 0;
  let journalGeneration = 0;
  let journalScope = '';
  // A page can observe reveal/authority before its corresponding pushed snapshot.
  let epochBridge: { snapshotEpoch: string; scope: string } | undefined;
  let snapshotEpoch = '';
  let disposed = false;

  function journalScopeOf(next: SnapshotDto): string {
    if (!next.game) return '';
    if (isHumanStoryteller(next.room, accountId)) return next.game.id + ':truth';
    const member = next.room.members.find(candidate => candidate.accountId === accountId);
    return member?.seat !== null && member?.seat !== undefined
      ? next.game.id + ':seat' + member.seat
      : next.game.id + ':' + (next.room.spectatorVisibility === 'storyteller' ? 'truth' : 'public');
  }
  function resetJournal(epoch: string) {
    journalEntries = []; journalSeen.clear(); rows.clear();
    journalOffset = 0; journalHead = 0; journalEpoch = epoch;
    historyOffset = 0; windowInitialized = false; historyTarget = undefined; historyPages = 0; historyRead = undefined;
    journalDirty = false; journalError = undefined;
    clearJournalRetry(); journalBackoff = 0;
    journalGeneration++;
  }
  function mergeJournalEntries(entries: readonly JournalEntry[], offset: number) {
    entries.forEach((entry, index) => {
      if (journalSeen.has(entry.id)) return;
      journalSeen.add(entry.id); rows.set(offset + index, entry);
    });
    // Delivery offsets, not raw chronological seq, define the authorized stream order.
    journalEntries = [...rows.entries()].sort(([a], [b]) => a - b).map(([, entry]) => entry);
  }

  function receiveSnapshot(next: SnapshotDto) {
    const scope = journalScopeOf(next);
    snapshotEpoch = next.game?.journalEpoch ?? '';
    const laggingEpoch = epochBridge?.snapshotEpoch === snapshotEpoch && epochBridge.scope === scope && scope === journalScope;
    if (scope !== journalScope || (snapshotEpoch !== journalEpoch && !laggingEpoch)) {
      journalScope = scope;
      epochBridge = undefined;
      resetJournal(snapshotEpoch);
    }
    if (!laggingEpoch) {
      if (snapshotEpoch === journalEpoch) epochBridge = undefined;
      journalHead = Math.max(journalHead, next.game?.journalHead ?? 0);
      if (!windowInitialized && journalHead > 0) {
        journalOffset = historyOffset = Math.max(0, journalHead - JOURNAL_PAGE_SIZE);
        windowInitialized = true;
        const phase = next.game?.phase === 'night' ? (next.game?.dayNumber ?? 0) * 2 : (next.game?.dayNumber ?? 1) * 2 - 1;
        historyTarget = Math.max(0, phase - 1);
      }
    }
  }

  function needsEarlier(): boolean {
    if (historyRead) return true;
    if (!historyOffset) return false;
    if (historyPages > 0) return true;
    if (historyTarget === undefined) return false;
    // Only a public phase boundary proves a whole phase was loaded. Delayed private
    // messages can carry an older clock and must not prematurely stop backfilling.
    return historyTarget === 0 || !journalEntries.some(entry => entry.event.type === 'phase.changed'
      && (entry.phase === 'night' ? entry.day * 2 : entry.day * 2 - 1) <= historyTarget!);
  }

  function loadEarlier(phaseKey?: `N${number}` | `D${number}` | 'all') {
    if (phaseKey) {
      const target = phaseKey === 'all' ? 0 : (Number(phaseKey.slice(1)) - 1) * 2 + (phaseKey.startsWith('D') ? 1 : 0);
      historyTarget = Math.min(historyTarget ?? target, target);
    } else if (!historyRead && historyOffset > 0) historyPages = 1;
    pullJournal(); publish();
  }

  /** One flight across all generations, including obsolete failures. */
  function pullJournal(): void {
    clearJournalRetry();
    if (disposed || !isConnected() || !journalEpoch || journalPulling) return;
    journalPulling = true;
    void (async () => {
      try {
        while (!disposed && isConnected() && journalEpoch && (journalDirty || journalHead > journalOffset || needsEarlier())) {
          const generation = journalGeneration;
          let live = journalDirty || journalHead > journalOffset;
          if (!live && !historyRead) {
            const start = Math.max(0, historyOffset - JOURNAL_PAGE_SIZE);
            historyRead = { start, cursor: start, end: historyOffset };
          }
          const afterOffset = live ? journalOffset : historyRead!.cursor;
          const requestedEpoch = journalEpoch;
          let page: JournalPageDto;
          try {
            page = await readPage(afterOffset, requestedEpoch);
          } catch (cause) {
            if (disposed) return;
            if (generation !== journalGeneration) continue;
            const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
            if (typeof code === 'string' && ['unauthenticated', 'session-replaced', 'not-member', 'room-not-found', 'room-closed', 'forbidden'].includes(code)) {
              resetJournal('');
              journalError = cause instanceof Error ? cause.message : '无权读取日志';
              publish();
              break;
            }
            if (live) journalDirty = true;
            if (isConnected()) {
              journalError = cause instanceof Error ? cause.message : '日志同步失败';
              scheduleJournalRetry();
            } else journalError = undefined;
            publish();
            break;
          }
          if (disposed) return;
          if (generation !== journalGeneration) continue;
          if (page.epoch !== requestedEpoch) {
            epochBridge = { snapshotEpoch, scope: journalScope };
            resetJournal(page.epoch);
            windowInitialized = true; live = true;
          }
          const offset = page.epoch === requestedEpoch ? afterOffset : 0;
          mergeJournalEntries(page.entries, offset);
          if (live) {
            journalOffset = offset + page.entries.length;
            journalDirty = page.hasMore;
          } else if (historyRead) {
            historyRead.cursor = offset + page.entries.length;
            if (historyRead.cursor >= historyRead.end) {
              historyOffset = historyRead.start; historyRead = undefined;
              historyPages = Math.max(0, historyPages - 1);
            }
          }
          journalHead = Math.max(journalHead, page.head);
          journalError = undefined; journalBackoff = 0;
          publish();
          // Never spin on a server page that cannot advance.
          if (!page.entries.length) { journalDirty = false; break; }
        }
      } finally {
        journalPulling = false;
      }
    })();
  }
  function clearJournalRetry() {
    if (journalRetry !== undefined) { clearTimeout(journalRetry); journalRetry = undefined; }
  }
  function scheduleJournalRetry() {
    if (disposed || journalRetry !== undefined) return;
    journalBackoff = journalBackoff === 0 ? 500 : Math.min(journalBackoff * 2, 10_000);
    journalRetry = setTimeout(() => { journalRetry = undefined; pullJournal(); }, journalBackoff);
  }

  return {
    view: (): JournalView => ({ entries: journalEntries, epoch: journalEpoch,
      loading: !!journalEpoch && (journalDirty || journalHead > journalOffset || needsEarlier()),
      hasEarlier: historyOffset > 0, loadingEarlier: needsEarlier(), error: journalError }),
    receiveSnapshot,
    loadEarlier,
    pull: pullJournal,
    disconnect: clearJournalRetry,
    dispose() {
      disposed = true;
      resetJournal('');
    },
  };
}
