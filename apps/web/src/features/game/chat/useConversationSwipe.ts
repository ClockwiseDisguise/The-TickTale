import { useRef, type TouchEvent } from 'react';

/** 只从列表项左滑进入，输入区留给原生文本编辑手势。 */
export function useConversationSwipe(open: boolean, back: () => void) {
  const start = useRef<{ x: number; y: number; row: HTMLButtonElement | null } | null>(null);
  return {
    onTouchStart(event: TouchEvent<HTMLDivElement>) {
      start.current = null;
      if (event.touches.length !== 1 || !(event.target instanceof Element)) return;
      const row = event.target.closest<HTMLButtonElement>('.mobile-chat-conversations > button');
      if (open ? !event.target.closest('.chat-messages, .chat-heading') : !row) return;
      const touch = event.touches[0]!;
      start.current = { x: touch.clientX, y: touch.clientY, row };
    },
    onTouchCancel() { start.current = null; },
    onTouchEnd(event: TouchEvent<HTMLDivElement>) {
      const origin = start.current;
      start.current = null;
      const touch = event.changedTouches[0];
      if (!origin || !touch || event.touches.length) return;
      const dx = touch.clientX - origin.x;
      if (Math.abs(dx) < 52 || Math.abs(dx) < Math.abs(touch.clientY - origin.y) * 2) return;
      if (dx < 0 && !open) origin.row?.click();
      if (dx > 0 && open) back();
    },
  };
}
