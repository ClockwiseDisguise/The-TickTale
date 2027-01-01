import { useCopy } from '../../../shared/i18n';
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useActionDeck, type DeckCursor, type DeckGroup } from './useActionDeck';
import { formatActionCopy } from './actionCopy';
import { ActionIcon } from '../night/ActionIcon';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { positionTabIndicator } from '../../../shared/motion';
import { roleTone } from '../text/GameText';
import './action-cards.css';

export type ActionDeckProps<T> = {
  leadingAction?: ReactNode;
  returnHint?: string;
  groups: DeckGroup<T>[]; current?: DeckCursor; render(card: T, controls?: ReactNode): ReactNode; empty?: ReactNode; label?: string; onGroupChange?: (id: string) => void;
};

export function ActionDeck<T extends { id: string }>(props: ActionDeckProps<T>) {
  const deck = useActionDeck(props.groups, props.current);
  return <ActionDeckView {...props} deck={deck} />;
}

export function ActionDeckView<T extends { id: string }>({ groups, current, returnHint, render, empty, label = '行动时间线', onGroupChange, deck, footerControls, historyControl, pagingUnit, leadingAction }: ActionDeckProps<T> & {
  deck: ReturnType<typeof useActionDeck<T>>;
  footerControls?: ReactNode;
  historyControl?: ReactNode;
  pagingUnit?: 'card' | 'step';
}) {
  const { t, label: localize, phase, seat } = useCopy();
  const deckId = useId();
  const tabs = useRef(new Map<string, HTMLButtonElement>());
  const tablist = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const panels = useRef(new Map<string, HTMLDivElement>());
  const focused = useRef<HTMLElement | undefined>(undefined);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const list = tablist.current;
    if (!list) return;
    const update = () => setEdges({ left: list.scrollLeft > 1, right: list.scrollLeft + list.clientWidth < list.scrollWidth - 1 });
    update();
    list.addEventListener('scroll', update, { passive: true });
    if (typeof ResizeObserver === 'undefined') return () => list.removeEventListener('scroll', update);
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return () => { list.removeEventListener('scroll', update); observer.disconnect(); };
  }, [groups.length]);
  const scrollTabs = (direction: number) => tablist.current?.scrollBy({ left: direction * Math.max(160, tablist.current.clientWidth * 0.6), behavior: 'smooth' });
  useLayoutEffect(() => {
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body && deck.cursor) panels.current.get(deck.cursor.cardId)?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    const list = tablist.current;
    const selected = deck.group && tabs.current.get(deck.group.id);
    const marker = indicator.current;
    if (!list || !selected || !marker) return;
    const reveal = () => {
      if (!marker.offsetParent) return;
      const { start, end } = positionTabIndicator(list, selected, marker);
      if (start < list.scrollLeft) list.scrollLeft = start;
      else if (end > list.scrollLeft + list.clientWidth) list.scrollLeft = end - list.clientWidth;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [deck.group?.id, groups.length, localize]);
  useEffect(() => {
    const list = tablist.current;
    if (!list) return;
    const onWheel = (event: WheelEvent) => {
      if (list.scrollWidth <= list.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener('wheel', onWheel, { passive: false });
    return () => list.removeEventListener('wheel', onWheel);
  }, []);
  const selectable = groups.filter(group => !group.disabled && group.cards.length);
  const moveGroup = (direction: number) => {
    const index = selectable.findIndex(group => group.id === deck.group?.id);
    const next = selectable[(index + direction + selectable.length) % selectable.length];
    if (next) { deck.browse({ groupId: next.id, cardId: next.cards[0]!.id }); onGroupChange?.(next.id); tabs.current.get(next.id)?.focus(); }
  };
  const roleQueue = groups.some(group => group.roleId);
  const roleSteps = roleQueue && pagingUnit !== 'card';
  const hint = deck.away && current ? returnHint : undefined;
  return <section className={`action-deck ${roleQueue ? 'action-deck--roles' : 'action-deck--phases'}`} aria-label={localize(label)} onFocusCapture={event => { if (event.target instanceof HTMLElement) focused.current = event.target; }}>
    <div className="action-deck__tabs-row">
      {leadingAction}
      <button type="button" className="action-deck__scroll" aria-label={t('向左滑动')} disabled={!edges.left} onClick={() => scrollTabs(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
      <div className="action-deck__tabs" ref={tablist} role="tablist" aria-label={t('行动阶段')} onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault(); moveGroup(event.key === 'ArrowRight' ? 1 : -1);
      }}>{groups.map((group, index) => {
        const period = /^第(\d+)(夜|天)$/.exec(group.label);
        const caption = period ? phase(period[2] === '夜', Number(period[1]), true) : localize(group.label);
        const dynamicIndex = group.isStatic ? undefined : groups.slice(0, index + 1).filter(item => !item.isStatic).length;
        return <Fragment key={group.id}>
          <button ref={element => { if (element) tabs.current.set(group.id, element); else tabs.current.delete(group.id); }} id={`${deckId}-tab-${group.id}`} type="button" role="tab" aria-selected={deck.group?.id === group.id} aria-label={group.seatNumber ? `${seat(group.seatNumber)} ${caption}` : caption}
            tabIndex={deck.group?.id === group.id ? 0 : -1} disabled={group.disabled || !group.cards.length} title={group.title && group.title !== group.label ? localize(group.title) : caption}
            className={group.isStatic ? 'action-deck__tab--static' : undefined}
            onClick={() => { deck.browse({ groupId: group.id, cardId: group.cards[0]!.id }); onGroupChange?.(group.id); }}>{roleQueue ? (() => {
              const category = group.roleId === '__minions' ? 'minion' : group.roleId === '__demon' ? 'demon' : roomRoleById(group.roleId)?.category;
              const tone = group.roleId === '__dawn' ? 'dawn' : ['__recognition', '__bluffs'].includes(group.roleId ?? '') ? 'evil' : roleTone(category);
              return <>
                <span className="action-deck__number">{group.seatNumber ? seat(group.seatNumber) : group.isStatic ? t('常驻') : String(dynamicIndex ?? index + 1).padStart(2, '0')}</span>
                <span className="action-deck__role-icon"><ActionIcon roleId={group.roleId} size={32} /></span>
                <span data-role-kind={category} className={`action-deck__name${tone ? ` action-deck__name--${tone}` : ''}`}>{caption}</span>
                {group.badge && <i className="action-deck__badge" aria-hidden="true">{group.badge === true ? '' : group.badge}</i>}
              </>;
            })() : caption}</button>
          {group.dividerAfter && <span className="action-deck__divider" aria-hidden="true" />}
        </Fragment>;
      })}
        {deck.group && <span className="action-deck__indicator" ref={indicator} aria-hidden="true" />}
      </div>
      <button type="button" className="action-deck__scroll" aria-label={t('向右滑动')} disabled={!edges.right} onClick={() => scrollTabs(1)}><ChevronRight size={16} aria-hidden="true" /></button>
    </div>
    {(!deck.group?.seatNumber || deck.group.cards.length > 1 || hint || historyControl) && <div className="action-deck__toolbar">
      <nav className="action-deck__paging" aria-label={roleQueue ? t('当前角色的行动步骤') : t('当前阶段的卡片')}>
        <button type="button" className="button button--secondary" disabled={deck.index <= 0} onClick={() => deck.group && deck.browse({ groupId: deck.group.id, cardId: deck.group.cards[deck.index - 1]!.id })}><ChevronUp size={14} aria-hidden="true" />{roleSteps ? t('上一步') : t('上一张')}</button>
        <span className="action-deck__index" aria-label={roleQueue ? t('当前步骤与总步骤') : t('当前张数与总张数')}>{deck.card ? deck.index + 1 : 0} / {deck.group?.cards.length ?? 0}</span>
        <button type="button" className="button button--secondary" disabled={!deck.group || deck.index >= deck.group.cards.length - 1} onClick={() => deck.group && deck.browse({ groupId: deck.group.id, cardId: deck.group.cards[deck.index + 1]!.id })}>{roleSteps ? t('下一步') : t('下一张')}<ChevronDown size={14} aria-hidden="true" /></button>
      </nav>
      {historyControl}
      <button type="button" className={`button action-deck__return ${hint ? 'button--primary' : 'button--ghost'}`}
        title={hint} aria-description={hint} disabled={!deck.away || !current}
        onClick={() => { deck.returnToCurrent(); if (current) tabs.current.get(current.groupId)?.focus(); }}>
        {formatActionCopy(roleQueue ? 'navigation.current' : 'navigation.current.phase')}
        <ArrowRight size={14} aria-hidden="true" />
      </button>
    </div>}
    <div className="action-deck__body">
      <div className="action-deck__content">
        {groups.flatMap(group => group.cards.map(card => <div key={card.id} ref={element => { if (element) panels.current.set(card.id, element); else panels.current.delete(card.id); }} tabIndex={-1} role="tabpanel" aria-labelledby={`${deckId}-tab-${group.id}`} hidden={deck.cursor?.cardId !== card.id || deck.cursor.groupId !== group.id} data-axis={deck.cursor?.cardId === card.id ? deck.axis : 'none'}>{render(card, card === deck.card ? footerControls : undefined)}</div>))}
        {!deck.card && empty}
      </div>
    </div>
  </section>;
}
