import { useEffect, useState } from 'react';
import type { RoomSnapshot } from '../model';

type Declaration = NonNullable<RoomSnapshot['pendingDeclaration']>;
type Result = NonNullable<RoomSnapshot['declarationResult']>;
type Notice = { declaration: Declaration; result?: Result; interrupted?: boolean };
type Ledger = { scope: string; seen: string[]; notices: Notice[] };

const identity = (declaration: Declaration) => `${declaration.actor}:${declaration.intentId}`;
function initial(scope: string): Ledger {
  let seen: string[] = [];
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(scope) ?? '[]');
    if (Array.isArray(stored)) seen = stored.filter((id): id is string => typeof id === 'string');
  } catch { /* A denied storage API does not prevent in-memory acknowledgement. */ }
  return { scope, seen, notices: [] };
}

function reconcile(ledger: Ledger, snapshot: RoomSnapshot): Ledger {
  const publication = snapshot.declarationPresentation;
  const notices = ledger.notices.filter(notice => !publication || publication.id !== notice.declaration.intentId || publication.actor !== notice.declaration.actor);
  function include(declaration: Declaration, result?: Result) {
    const id = identity(declaration);
    if (ledger.seen.includes(id)) return;
    const index = notices.findIndex(notice => identity(notice.declaration) === id);
    if (index < 0) notices.push({ declaration, result });
    else if (result && notices[index]!.declaration.target === declaration.target) notices[index] = { declaration, result };
    else if (!result && notices[index]!.interrupted) notices[index] = { ...notices[index]!, interrupted: false };
  }
  const pending = snapshot.pendingDeclaration;
  const result = snapshot.declarationResult;
  if (pending && (!publication || publication.id !== pending.intentId || publication.actor !== pending.actor)) include(pending);
  if (result && (!publication || publication.id !== result.intentId || publication.actor !== result.actor) && (!pending || identity(result) === identity(pending) || notices.some(notice => identity(notice.declaration) === identity(result)))) include(result, result);
  for (let index = 0; index < notices.length; index++) {
    const notice = notices[index]!;
    if (notice.result || (pending && identity(pending) === identity(notice.declaration))) continue;
    const entry = snapshot.journal.findLast(entry => entry.event.type === 'declaration.resolved' &&
      entry.event.actor === notice.declaration.actor && entry.event.intentId === notice.declaration.intentId);
    if (entry?.event.type === 'declaration.resolved') {
      notices[index] = { declaration: notice.declaration, result: { ...notice.declaration,
        text: entry.event.died ? `座位 ${entry.event.target} 死亡` : '没有发生任何事' } };
    } else if (snapshot.network.connection === 'connected' && (snapshot.lifecycle === 'failed' || snapshot.phase === 'finished')) {
      notices[index] = { ...notice, interrupted: true };
    }
  }
  return { ...ledger, notices };
}

/** Keep public ceremonies blocking until their own authoritative result is acknowledged. */
export function usePublicDeclaration(snapshot: RoomSnapshot, viewerScope: string) {
  const scope = `ticktale.public-declarations:${viewerScope}:${snapshot.gameId ?? snapshot.startedAt}`;
  const [ledger, setLedger] = useState(() => initial(scope));
  const current = reconcile(ledger.scope === scope ? ledger : initial(scope), snapshot);
  useEffect(() => {
    setLedger(previous => reconcile(previous.scope === scope ? previous : initial(scope), snapshot));
  }, [snapshot, scope]);
  const notice = current.notices[0];
  function acknowledge() {
    if (!notice || (!notice.result && !notice.interrupted)) return;
    const id = identity(notice.declaration);
    const seen = [...new Set([...current.seen, id])];
    try { sessionStorage.setItem(scope, JSON.stringify(seen)); } catch { /* The current view still remembers acknowledgement. */ }
    setLedger({ ...current, seen, notices: current.notices.filter(item => identity(item.declaration) !== id) });
  }
  return { notice, acknowledge };
}
