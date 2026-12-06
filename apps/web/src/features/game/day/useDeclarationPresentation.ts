import { useEffect, useState } from 'react';
import type { RoomSnapshot } from '../model';

type Presentation = NonNullable<RoomSnapshot['declarationPresentation']>;
type Ledger = { scope: string; seen: string[]; pending: Presentation[] };
const identity = (presentation: Presentation) => `${presentation.actor}:${presentation.id}`;
function initial(scope: string): Ledger {
  try { const stored: unknown = JSON.parse(sessionStorage.getItem(scope) ?? '[]'); return { scope, seen: Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [], pending: [] }; }
  catch { return { scope, seen: [], pending: [] }; }
}
function reconcile(ledger: Ledger, presentation: Presentation | undefined): Ledger {
  if (!presentation || ledger.seen.includes(identity(presentation))) return ledger;
  const index = ledger.pending.findIndex(item => identity(item) === identity(presentation));
  const pending = [...ledger.pending];
  if (index < 0) pending.push(presentation);
  else if (pending[index]?.stage !== 'revealed' || presentation.stage === 'revealed') pending[index] = presentation;
  return { ...ledger, pending };
}
export function useDeclarationPresentation(snapshot: RoomSnapshot, viewerScope: string) {
  const scope = `ticktale.declaration-publications:${viewerScope}:${snapshot.gameId ?? snapshot.startedAt}`;
  const [ledger, setLedger] = useState(() => initial(scope));
  const current = reconcile(ledger.scope === scope ? ledger : initial(scope), snapshot.declarationPresentation);
  useEffect(() => { setLedger(previous => reconcile(previous.scope === scope ? previous : initial(scope), snapshot.declarationPresentation)); }, [scope, snapshot.declarationPresentation]);
  const presentation = current.pending[0];
  return { presentation, acknowledge() {
    if (presentation?.stage !== 'revealed') return;
    const seen = [...new Set([...current.seen, identity(presentation)])];
    try { sessionStorage.setItem(scope, JSON.stringify(seen)); } catch { /* The current view retains acknowledgement. */ }
    setLedger({ ...current, seen, pending: current.pending.filter(item => identity(item) !== identity(presentation)) });
  } };
}
