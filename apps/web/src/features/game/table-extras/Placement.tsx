import { useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent, type PointerEvent } from 'react';
import type { Seat } from '../model';
import type { circularSeatLayout } from '../seats/seatLayout';
import { longTablePosition } from '../seats/seatView';
import type { Selection } from '../selection/types';
import { gaps, placementCommand } from './table';
import type { TableControls } from './useTableExtras';
import './placement.css';

type Draft = { kind: 'hover'; after: number } | { kind: 'chosen'; anchor: number };

export function usePlacement(selection: Selection | null, seats: Seat[], choose: (id: string) => void) {
  const { t } = useCopy();
  const placement = selection?.placement;
  const [draft, setDraft] = useState<Draft>();
  const timer = useRef<{ after: number; timeout: number }>(undefined);
  function stop() {
    window.clearTimeout(timer.current?.timeout);
    timer.current = undefined;
  }
  useEffect(() => {
    setDraft(undefined);
    return stop;
  }, [placement]);
  if (!placement) return;
  const { candidate, order } = placement;
  const spaces = gaps(order, candidate.seat);
  const pinned = seats.find(seat => seat.id === selection.selected[0])?.number;
  const hovering = !pinned && draft?.kind === 'hover';
  const anchor = pinned && draft?.kind === 'chosen' ? draft.anchor : undefined;
  const plan = spaces.find(gap => gap.after === (pinned ?? (hovering ? draft.after : undefined)));
  const sides = (number: number) => [spaces.find(gap => gap.after === number), spaces.find(gap => gap.next === number)]
    .filter(gap => gap !== undefined);
  const otherSide = anchor && sides(anchor).find(gap => gap.after !== pinned);
  function pin(after: number, focus = after) {
    stop();
    const seat = seats.find(item => item.number === after);
    if (!seat) return;
    setDraft({ kind: 'chosen', anchor: focus });
    if (after !== pinned) choose(seat.id);
  }
  function pickSeat(number: number) {
    if (number === anchor) {
      if (otherSide) pin(otherSide.after, anchor);
      return;
    }
    const choices = sides(number);
    // 连续点相邻两人时，优先选两人之间的空隙。反向点选也适用。
    const chosen = choices.find(gap => gap.after === anchor || gap.next === anchor) ?? choices[0];
    if (chosen) pin(chosen.after, number);
  }
  function preview(after?: number) {
    stop();
    if (!pinned) setDraft(after ? { kind: 'hover', after } : undefined);
  }
  function previewHandlers(after?: number) {
    return {
      onPointerMove(event: PointerEvent) {
        if (!after || pinned || event.pointerType !== 'mouse' || event.buttons || timer.current?.after === after) return;
        stop();
        if (plan?.after === after) return;
        timer.current = { after, timeout: window.setTimeout(() => preview(after), 120) };
      },
      onPointerLeave: stop, onPointerDown: stop, onPointerCancel: stop,
      onFocus(event: FocusEvent) { if (event.target.matches(':focus-visible')) preview(after); },
    };
  }
  function seatProps(number: number) {
    if (number === candidate.seat) return { inert: true, 'data-mark': 'original' };
    return {
      'data-mark': number === plan?.after || number === plan?.next ? 'neighbor' : undefined,
      ...previewHandlers(sides(number)[0]?.after),
      onClickCapture(event: MouseEvent) { event.stopPropagation(); pickSeat(number); },
    };
  }
  const hint = hovering ? '点击选定位置' : otherSide ? `再点 ${anchor} 号换边` : plan ? '点玩家重新选' : '预览仅自己可见';
  const name = (number: number) => seats.find(item => item.number === number)?.name ?? t('空座位');
  return { placement, spaces, name, plan, hovering, preview, pin, previewHandlers, seatProps, hint };
}

type Trial = NonNullable<ReturnType<typeof usePlacement>>;
type Layout = ReturnType<typeof circularSeatLayout>;

function gapPosition(i: number, count: number, layout?: Layout) {
  if (!layout) {
    const a = longTablePosition(i, count);
    const b = longTablePosition((i + 1) % count, count);
    const side = a.side === b.side ? a.side : a.side === 'center' ? b.side : b.side === 'center' ? a.side : 'across';
    const row = Math.max(a.row, b.row);
    const column = side === 'across' ? '1 / 3' : side === 'left' ? '1 / 2' : '2 / 3';
    return { side, style: { gridColumn: column, gridRow: `${row} / ${row + 1}` } };
  }
  if (layout.tabletop) {
    // 方桌的四角和跨越 1 号的间隙都取真实相邻坐标，不沿用圆桌的等分角度。
    const a = layout.positions[i]!;
    const b = layout.positions[(i + 1) % count]!;
    const frame = layout.tabletop;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y + layout.labelHeight) / 2 + 1;
    if (a.y === b.y) {
      const edge = y < layout.center.y ? frame.y : frame.y + frame.height;
      return { side: 'square-column', style: { left: x - 18, top: edge - 21, width: 36, height: 42 } };
    }
    const edge = x < layout.center.x ? frame.x : frame.x + frame.width;
    return { side: 'square-row', style: { left: edge - 22, top: y - 16, width: 44, height: 32 } };
  }
  const step = 2 * Math.PI / count;
  const angle = (i + .5) * step;
  const { center, positions } = layout;
  // 预览从内圈座号向圆心延伸，避开头像下方的昵称和角色。
  const seatRadius = Math.hypot(positions[i]!.x - center.x, positions[i]!.y - center.y);
  const markerRadius = Math.max(18, layout.numberRadius - 22);
  const height = Math.max(28, Math.min(54, seatRadius - markerRadius - 16));
  const radius = markerRadius + height / 2;
  const width = Math.min(46, 2 * radius * Math.sin(step / 2));
  const style = {
    left: center.x + Math.sin(angle) * radius - width / 2,
    top: center.y - Math.cos(angle) * radius - height / 2,
    width, height, transform: `rotate(${angle}rad)`, '--reverse': `${-angle}rad`,
  } as CSSProperties;
  return { side: 'circle', style };
}

// 命中区域始终相对已有座位定位，候选人和预览标记不占用网格。
export function PlacementTargets({ trial, layout }: { trial: Trial; layout?: Layout }) {
  const { spaces, placement, name, plan, hovering, previewHandlers, pin } = trial;
  return <div className="extras-targets" role="group" aria-label="选择两人之间的位置">
    {spaces.map(({ after, next, index }) => {
      const { style, side } = gapPosition(index, placement.order.length, layout);
      const active = after === plan?.after;
      return <button key={after} type="button" className="extras-gap" data-side={side}
        data-live={active || undefined} aria-pressed={active && !hovering} style={style}
        aria-label={`${after}号 ${name(after)} 与 ${next}号 ${name(next)} 之间`}
        {...previewHandlers(after)} onClick={() => pin(after)}>
        {active && <span className="extras-drop" aria-hidden="true">{placement.candidate.seat}号</span>}
      </button>;
    })}
  </div>;
}

export function PlacementDock({ controls, trial }: { controls: TableControls; trial: Trial }) {
  const { t } = useCopy();
  const { plan, name, hovering, placement } = trial;
  const { blocked, commit, cancelSelection, finishSelection } = controls;
  const moving = placement.candidate.kind === 'move';
  const ready = !(moving ? blocked : controls.admissionBlocked) && plan && !hovering;
  function confirm() {
    if (ready && plan) commit(placementCommand(placement, plan.after), finishSelection, placement.candidate.seat);
  }
  return <div className="mobile-selection-dock table-dock" aria-label="确认座次">
    <div role="status">{plan
      ? <div className="table-sequence">
          <b>{plan.after} 号与 {plan.next} 号之间</b>
          <small>{name(plan.after)} · {name(plan.next)}</small>
        </div>
      : <div className="table-instruction"><b>点一位玩家预览</b><small>也可以点两人之间</small></div>}
    </div>
    <button type="button" className="button button--secondary" onClick={cancelSelection}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={!ready} onClick={confirm}>
      {moving ? '确认移座' : controls.table.canReserveTraveler ? t('确认预约') : '确认入座'}
    </button>
  </div>;
}
