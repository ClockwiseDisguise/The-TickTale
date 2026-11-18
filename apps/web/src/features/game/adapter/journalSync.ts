import { isHumanStoryteller } from '../../../shared/roomIdentity';
import type { JournalEntry } from '@ticktale/core';
import type { JournalPageDto, SnapshotDto } from '@ticktale/protocol';

export interface JournalView {
  entries: JournalEntry[];
  epoch: string;
  loading?: boolean;
  error?: string;
}

type ReadPage = (afterOffset: number, epoch: string) => Promise<JournalPageDto>;

export function createJournalSync(accountId: string, readPage: ReadPage, isConnected: () => boolean, publish: () => void) {
  // Cursor counts delivered entries; raw chronological seq can arrive out of order.
  let journalEntries: JournalEntry[] = [];
  const journalSeen = new Set<string>();
  let journalOffset = 0;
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
    journalEntries = []; journalSeen.clear();
    journalOffset = 0; journalHead = 0; journalEpoch = epoch;
    journalDirty = false; journalError = undefined;
    clearJournalRetry(); journalBackoff = 0;
    journalGeneration++;
  }
  function mergeJournalEntries(entries: readonly JournalEntry[]) {
    const fresh = entries.filter(entry => {
      if (journalSeen.has(entry.id)) return false;
      journalSeen.add(entry.id); return true;
    });
    journalEntries = [...journalEntries, ...fresh];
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
    }
  }

  /** One flight across all generations, including obsolete failures. */
  function pullJournal(): void {
    clearJournalRetry();
    if (disposed || !isConnected() || !journalEpoch || journalPulling) return;
    journalPulling = true;
    void (async () => {
      try {
        while (!disposed && isConnected() && journalEpoch && (journalDirty || journalHead > journalOffset)) {
          const generation = journalGeneration;
          const afterOffset = journalOffset;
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
            journalDirty = true;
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
          }
          mergeJournalEntries(page.entries);
          journalOffset = (page.epoch === requestedEpoch ? afterOffset : 0) + page.entries.length;
          journalHead = Math.max(journalHead, page.head);
          journalDirty = page.hasMore;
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
    view: (): JournalView => ({ entries: journalEntries, epoch: journalEpoch, loading: !!journalEpoch && (journalDirty || journalHead > journalOffset), error: journalError }),
    receiveSnapshot,
    pull: pullJournal,
    disconnect: clearJournalRetry,
    dispose() {
      disposed = true;
      resetJournal('');
    },
  };
}
