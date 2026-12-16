import { GripVertical, Minus } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';

type Row = { id: string; name: string; icon: string };
type Drag = {
  pointer: number;
  from: number;
  startY: number;
  clientY: number;
  rowHeight: number;
  body: HTMLElement;
  scrollTop: number;
  frame?: number;
};

export function ScriptOrder({ scripts, reorder, remove, saving }: {
  scripts: Row[];
  saving: boolean;
  reorder(ids: string[]): void;
  remove(id: string): void;
}) {
  const drag = useRef<Drag | null>(null);
  const [move, setMove] = useState<{ from: number; to: number; offset: number }>();
  const [announcement, setAnnouncement] = useState('');

  function commit(from: number, to: number) {
    if (from === to || to < 0 || to >= scripts.length) return;
    const ids = scripts.map(item => item.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    reorder(ids);
    setAnnouncement(scripts[from]!.name + '已移至第' + (to + 1) + '位');
  }

  function position(d: Drag) {
    const dy = d.clientY - d.startY + d.body.scrollTop - d.scrollTop;
    const offset = Math.max(-d.from * d.rowHeight, Math.min(dy, (scripts.length - 1 - d.from) * d.rowHeight));
    return { from: d.from, to: d.from + Math.round(offset / d.rowHeight), offset };
  }

  function preview(d: Drag) {
    if (drag.current !== d) return;
    const { top, bottom } = d.body.getBoundingClientRect();
    const before = d.body.scrollTop;
    if (d.clientY < top + 34) d.body.scrollTop -= 9;
    else if (d.clientY > bottom - 34) d.body.scrollTop += 9;
    setMove(position(d));
    d.frame = d.body.scrollTop === before ? undefined : requestAnimationFrame(() => preview(d));
  }

  function begin(event: PointerEvent<HTMLButtonElement>, from: number) {
    if (saving || !event.isPrimary || event.button !== 0 || drag.current) return;
    const handle = event.currentTarget;
    const body = handle.closest<HTMLElement>('.modal__body');
    if (!body) return;
    const rowHeight = handle.getBoundingClientRect().height;
    if (!rowHeight) return;
    handle.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, from, startY: event.clientY, clientY: event.clientY, rowHeight, body, scrollTop: body.scrollTop };
    setMove(position(drag.current));
  }

  function update(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    d.clientY = event.clientY;
    if (d.frame === undefined) preview(d);
  }

  function cancel() {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setMove(undefined);
  }
  useEffect(() => () => {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
  }, []);

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    d.clientY = event.clientY;
    cancel();
    commit(d.from, position(d).to);
  }

  function offset(index: number) {
    if (!move) return;
    if (index === move.from) return 'translateY(' + move.offset + 'px)';
    if (index > move.from && index <= move.to) return 'translateY(-100%)';
    if (index < move.from && index >= move.to) return 'translateY(100%)';
  }
  return <><div className="script-order" aria-label="常用剧本排序" role="list">
    {scripts.map((script, index) => <div role="listitem" key={script.id}
      className={move?.from === index ? 'script-order__row is-dragging' : 'script-order__row'}
      style={{ transform: offset(index) }}>
      <button type="button" className="script-order__handle" aria-disabled={saving}
        aria-label={script.name + '，第' + (index + 1) + '位，拖动或用上下方向键排序'}
        onPointerDown={event => begin(event, index)} onPointerMove={update} onPointerUp={finish}
        onLostPointerCapture={cancel} onPointerCancel={cancel}
        onKeyDown={event => {
          if (event.key === 'Escape' && drag.current) { event.preventDefault(); cancel(); return; }
          if (saving || drag.current || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          commit(index, index + (event.key === 'ArrowUp' ? -1 : 1));
        }}>
        <GripVertical size={18} aria-hidden="true" /><img src={script.icon} alt="" draggable={false} />
        <span>{script.name}</span>
      </button>
      <button type="button" className="icon-button" aria-label={'移出常用' + script.name}
        disabled={saving || !!move} onClick={() => remove(script.id)}><Minus size={18} /></button>
    </div>)}
  </div><div className="sr-only" role="status">{announcement}</div></>;
}
