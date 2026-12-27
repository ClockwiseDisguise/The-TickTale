import { useState, type PointerEvent } from 'react';

export function useRoleDrag(move: (from: string, to: string) => void) {
  const [drag, setDrag] = useState<{ from: string; to: string }>();
  function target(event: PointerEvent) {
    const { clientX, clientY, currentTarget } = event;
    const scroller = currentTarget.closest<HTMLElement>('[data-role-scroll]');
    const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-sort-role]');
    return scroller && row && scroller.contains(row) ? row.dataset.sortRole : undefined;
  }
  function bind(id: string) {
    return {
      'data-sort-role': id,
      'data-dragging': drag?.from === id || undefined,
      'data-target': drag?.to === id && drag.from !== id || undefined,
      onPointerDown(event: PointerEvent) {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ from: id, to: id });
      },
      onPointerMove(event: PointerEvent) {
        if (drag?.from !== id) return;
        const scroller = event.currentTarget.closest<HTMLElement>('[data-role-scroll]');
        if (scroller) {
          const rect = scroller.getBoundingClientRect();
          if (event.clientY < rect.top + 24) scroller.scrollTop -= 12;
          if (event.clientY > rect.bottom - 24) scroller.scrollTop += 12;
        }
        const to = target(event) ?? id;
        if (to !== drag.to) setDrag({ from: id, to });
      },
      onPointerUp(event: PointerEvent) {
        if (drag?.from !== id) return;
        const to = target(event);
        if (to && to !== id) move(id, to);
        setDrag(undefined);
      },
      onLostPointerCapture() { setDrag(undefined); },
    };
  }
  return { bind, drag };
}
