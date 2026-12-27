import { useEffect, useRef, useState } from 'react';
import type { NightAction } from '../model';

export function needsDecision(action?: NightAction) {
  return !!action?.decision?.canAnswer && action.canAnswer !== false
    && (action.status === 'active' || action.status === 'delegated');
}

export type DeckCursor = { groupId: string; cardId: string };
export type DeckGroup<T> = {
  id: string; label: string; title?: string; disabled?: boolean; roleId?: string;
  /** Static utility card (e.g. daytime Tinker / Madness tools) placed before the divider. */
  isStatic?: boolean;
  /** Seat for a storyteller recording shortcut. */
  seatNumber?: number;
  /** Render a vertical divider right after this group tab. */
  dividerAfter?: boolean;
  /** Optional attention dot or counter badge on the tab. */
  badge?: string | number | true;
  cards: T[];
};
export function movement(before: DeckCursor, after: DeckCursor): 'x' | 'y' | 'none' {
  if (before.cardId === after.cardId) return 'none';
  return before.groupId === after.groupId ? 'y' : 'x';
}

const sameCursor = (a?: DeckCursor, b?: DeckCursor) => !!a && !!b && a.groupId === b.groupId && a.cardId === b.cardId;

export function useActionDeck<T extends { id: string }>(groups: DeckGroup<T>[], current?: DeckCursor) {
  const [viewed, setViewed] = useState<DeckCursor>();
  const [axis, setAxis] = useState<'x' | 'y' | 'none'>('none');
  const prevCurrent = useRef<DeckCursor | undefined>(current);
  const previousCards = useRef(new Set(groups.flatMap(group => group.cards.map(card => card.id))));

  useEffect(() => {
    const prev = prevCurrent.current;
    if (current && prev && !sameCursor(prev, current)) {
      const newCardInViewedGroup = viewed?.groupId === current.groupId && !previousCards.current.has(current.cardId);
      if (!viewed || sameCursor(viewed, prev) || newCardInViewedGroup) {
        setAxis(movement(newCardInViewedGroup && viewed ? viewed : prev, current));
        setViewed(undefined);
      }
    }
    prevCurrent.current = current;
    previousCards.current = new Set(groups.flatMap(group => group.cards.map(card => card.id)));
  }, [current?.groupId, current?.cardId, viewed]);

  const valid = (cursor: DeckCursor | undefined) => cursor && groups.some(group => group.id === cursor.groupId && group.cards.some(card => card.id === cursor.cardId));
  const first = groups.find(group => !group.disabled && group.cards.length);
  const viewedGroup = viewed && groups.find(group => group.id === viewed.groupId && !group.disabled && group.cards.length);
  const cursor = valid(viewed) ? viewed! : viewedGroup ? { groupId: viewedGroup.id, cardId: viewedGroup.cards[0]!.id }
    : valid(current) ? current! : first ? { groupId: first.id, cardId: first.cards[0]!.id } : undefined;
  const group = groups.find(group => group.id === cursor?.groupId);
  const index = group?.cards.findIndex(card => card.id === cursor?.cardId) ?? -1;
  function browse(next: DeckCursor) {
    if (!valid(next)) return;
    setAxis(cursor ? movement(cursor, next) : 'none');
    setViewed(sameCursor(next, current) ? undefined : next);
  }
  return { cursor, group, index, card: group?.cards[index], axis, browse,
    away: !!current && !!cursor && !sameCursor(current, cursor),
    returnToCurrent() { if (current && valid(current)) { setAxis(cursor ? movement(cursor, current) : 'none'); setViewed(undefined); } },
  };
}
