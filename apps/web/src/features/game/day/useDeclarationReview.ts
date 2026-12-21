import { useEffect, useState } from 'react';
import { isStoryteller, type RoomSnapshot } from '../model';

export function declarationOwner(snapshot: RoomSnapshot, actor: number) {
  return snapshot.viewer === 'player' && snapshot.seats.some(seat => seat.id === snapshot.selfSeatId && seat.number === actor);
}

function readSeen(scope: string): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(scope) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

/** Only the review's public draft belongs to its author; true state and plans stay in the host DTO. */
export function useDeclarationReview(snapshot: RoomSnapshot, viewerScope: string) {
  const scope = `ticktale.declaration-reviews:${viewerScope}:${snapshot.gameId ?? snapshot.startedAt}`;
  const [ledger, setLedger] = useState(() => ({ scope, seen: readSeen(scope) }));
  const seen = ledger.scope === scope ? ledger.seen : readSeen(scope);
  const pending = snapshot.pendingDeclarationReview;
  const result = snapshot.declarationReviewResult;
  const ceremony = result?.allowed && ([snapshot.pendingDeclaration, snapshot.declarationResult]
    .some(item => item?.actor === result.actor && item.intentId === result.id) || snapshot.declarationPresentation?.id === result.id && snapshot.declarationPresentation.actor === result.actor);
  function remember(id: string) {
    const next = [...new Set([...seen, id])];
    try { sessionStorage.setItem(scope, JSON.stringify(next)); } catch { /* Keep acknowledgement in memory when storage is unavailable. */ }
    setLedger({ scope, seen: next });
  }
  useEffect(() => {
    if (ceremony && result && !seen.includes(result.id)) remember(result.id);
  }, [scope, ceremony, result?.id]);
  const review = pending && (isStoryteller(snapshot) || declarationOwner(snapshot, pending.actor)) ? pending : undefined;
  // An approved declaration may still need its author's group response or follow-up choice.
  const answering = result?.allowed && snapshot.myAction?.decision?.kind === 'choose' && snapshot.myAction.decision.canAnswer;
  const outcome = !review && result && !isStoryteller(snapshot) && declarationOwner(snapshot, result.actor)
    && result.day === snapshot.round && !seen.includes(result.id) && !ceremony && !answering ? result : undefined;
  return { review, outcome, acknowledge: () => { if (outcome) remember(outcome.id); } };
}
