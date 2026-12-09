// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { SeatDisplaySettings } from '../../src/features/game/seats/SeatDisplaySettings';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { circularSeatLayout } from '../../src/features/game/seats/seatLayout';
import { isStoryteller } from '../../src/features/game/model';

let viewport = { width: 500, height: 780 };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.callback([{ target, contentRect: viewport } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderRing(count = 7) {
  const snapshot = hostSnapshot();
  snapshot.seats = Array.from({ length: count }, (_, index) => ({
    ...snapshot.seats[index % 7]!, id: `seat-${index}`, number: index + 1, name: `玩家${index + 1}`,
  }));
  return render(<SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} />);
}

function drunkGame() { const snapshot=hostSnapshot(); snapshot.secretSeats[0]={id:'s1',trueRole:'Drunk',perceivedRole:'Washerwoman',trueFaction:'good',drunk:true,poisoned:false}; return snapshot; }

it.each([[10, false], [12, false], [13, true]])('chooses the default seat layout for %i seats', (count, list) => {
  const view = renderRing(count);
  expect(Boolean(view.container.querySelector('.table-view--mobile-list'))).toBe(list);
});

it('uses the circle while picking a player and restores the saved list layout afterward', () => {
  const props = { snapshot: hostSnapshot(), seatView: 'list' as const, onChoose() {}, onSeat() {}, onManage() {}, now: 0 };
  const selection = { kind: 'players' as const, count: 1, eligible: ['s2'], selected: [], title: '选择玩家', complete() {} };
  const view = render(<SeatRing {...props} selection={selection} />);
  expect(view.container.querySelector('.table-view--mobile-list')).toBeNull();
  expect(view.container.querySelectorAll('.game-seat--eligible')).toHaveLength(1);
  view.rerender(<SeatRing {...props} selection={null} />);
  expect(view.container.querySelector('.table-view--mobile-list')).toBeTruthy();
});

it('offers a compact mobile list for a crowded table and preserves seat actions when switching', () => {
  const snapshot = hostSnapshot();
  snapshot.seats = Array.from({ length: 15 }, (_, index) => ({
    ...snapshot.seats[index % 7]!, id: `seat-${index}`, number: index + 1, name: `玩家${index + 1}`,
  }));
  function Table() {
    const [seatView, setSeatView] = useState<'circle' | 'list' | null>(null);
    return <><SeatDisplaySettings avatars onAvatarsChange={() => {}} seatView={seatView} seatCount={snapshot.seats.length} onSeatViewChange={setSeatView} /><SeatRing snapshot={snapshot} seatView={seatView} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} /></>;
  }
  const { container } = render(<Table />);
  expect(container.querySelector('.table-view--mobile-list')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  fireEvent.click(screen.getByRole('button', { name: '圆桌' }));
  expect(container.querySelector('.table-view--mobile-list')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '座位列表' }));
  expect(container.querySelectorAll('.seat-position')).toHaveLength(15);
  expect(screen.getByRole('button', { name: /^15号，/ })).toBeTruthy();
});

it('keeps the circular canvas height after switching through the mobile list grid', () => {
  viewport = { width: 390, height: 780 };
  const observers: { callback: ResizeObserverCallback; target?: Element }[] = [];
  vi.stubGlobal('ResizeObserver', class {
    target?: Element;
    constructor(readonly callback: ResizeObserverCallback) { observers.push(this); }
    observe(target: Element) { this.target = target; this.callback([{ target, contentRect: viewport } as ResizeObserverEntry], this as unknown as ResizeObserver); }
    disconnect() {}
  });
  const snapshot = hostSnapshot();
  const props = { snapshot, selection: null, seatView: 'circle' as const, onChoose() {}, onSeat() {}, onManage() {}, now: 0 };
  const view = render(<SeatRing {...props} />);
  const ring = () => view.container.querySelector<HTMLElement>('.seat-ring')!;
  const resize = (height: number) => observers.forEach(observer => observer.callback(
    [{ target: observer.target, contentRect: { width: 390, height } } as ResizeObserverEntry], {} as ResizeObserver,
  ));
  expect(ring().style.height).toBe('780px');
  view.rerender(<SeatRing {...props} seatView="list" />);
  ring().style.display = 'grid'; // 等价于窄屏列表样式
  resize(280);
  expect(ring().style.height).toBe('780px');
  ring().style.display = '';
  view.rerender(<SeatRing {...props} />);
  expect(ring().style.height).toBe('780px');
});

it.each(['night', 'day', 'finished'] as const)('keeps the actual drunk perception visible and read-only during %s', phase => {
  const snapshot = { ...drunkGame(), phase }; if (!isStoryteller(snapshot)) throw new Error('Expected storyteller');
  // Running-game DTOs need not retain the setup draft.
  delete snapshot.secretSeats[0]!.presetPerceivedRole;
  const change = vi.fn();
  render(<SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} onPerceivedRole={change} now={0} />);
  const marker = screen.getByRole('img', { name: '1号酒鬼认知角色：洗衣妇' });
  expect(marker.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Washerwoman.webp');
  expect(screen.queryByRole('button', { name: '设置1号酒鬼认知角色' })).toBeNull();
  fireEvent.click(marker);
  expect(change).not.toHaveBeenCalled();
});

it('offers the lunatic demon disguise on the seat until roles are dealt', () => {
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [{ seat: 1, id: 'disguise', prompt: '疯子：选择他自以为是的恶魔角色', candidates: ['Imp', 'Pukka'] }] });
  snapshot.secretSeats[0] = { id: 's1', presetRole: 'Lunatic', presetPerceivedRole: 'Imp', trueFaction: 'good', drunk: false, poisoned: false };
  const change = vi.fn();
  const props = { snapshot, selection: null, onChoose() {}, onSeat() {}, onManage() {}, onPerceivedRole: change, now: 0 };
  const view = render(<SeatRing {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '设置1号疯子认知角色' }));
  expect(change).toHaveBeenCalledTimes(1);
  view.rerender(<SeatRing {...props} snapshot={{ ...snapshot, rolesDealt: true }} />);
  expect(screen.queryByRole('button', { name: '设置1号疯子认知角色' })).toBeNull();
  expect(screen.queryByRole('img', { name: /疯子认知角色/ })).toBeNull();
});

it('offers the Alchemist ability in the seat corner and shows the selected Minion', () => {
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [{ seat: 1, id: 'ability', prompt: '炼金术士能力', candidates: ['Poisoner'], value: 'Poisoner' }] });
  snapshot.secretSeats[0] = { id: 's1', presetRole: 'Alchemist', trueFaction: 'good', drunk: false, poisoned: false };
  const change = vi.fn();
  const props = { snapshot, selection: null, onChoose() {}, onSeat() {}, onManage() {}, onPerceivedRole: change, now: 0 };
  const view = render(<SeatRing {...props} />);
  const marker = screen.getByRole('button', { name: '设置1号炼金术士能力' });
  expect(marker.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Poisoner.webp');
  fireEvent.click(marker);
  expect(change).toHaveBeenCalledWith(snapshot.seats[0]);
  view.rerender(<SeatRing {...props} snapshot={{ ...snapshot, rolesDealt: true }} />);
  expect(screen.queryByRole('button', { name: '设置1号炼金术士能力' })).toBeNull();
});

it.each(['night', 'finished'] as const)('uses only public drunk information for the player view during %s', phase => {
  const snapshot = playerSnapshot({phase});
  if(phase==='finished') snapshot.seats[0]={...snapshot.seats[0]!,revealedRole:'Drunk',perceivedReveal:'Washerwoman'};
  render(<SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} />);
  const marker = screen.queryByRole('img', { name: '1号酒鬼认知角色：洗衣妇' });
  if (phase === 'finished') expect(marker).toBeTruthy();
  else { expect(marker).toBeNull(); expect(snapshot.myRole?.roleId).toBe('Washerwoman'); }
});

it.each([[500, 780, 7], [740, 320, 7], [320, 500, 15], [800, 500, 15]])(
  'keeps %i × %i containers circular with %i evenly spaced seats', (width, height, count) => {
    viewport = { width, height };
    const { container } = renderRing(count);
    const ring = container.querySelector<HTMLElement>('.seat-ring')!;
    const centerX = (Number.parseFloat(ring.style.width) || width) / 2;
    const centerY = (Number.parseFloat(ring.style.height) || height) / 2;
    const coordinate = (value: string, center: number) => {
      if (!value.startsWith('calc(')) return Number.parseFloat(value);
      const offset = value.match(/([+-])\s*([-\d.e+]+)px\)$/)!;
      return center + Number(offset[2]) * (offset[1] === '-' ? -1 : 1);
    };
    const coordinates = [...ring.querySelectorAll<HTMLElement>('.seat-position')].map(seat => ({
      x: coordinate(seat.style.left, centerX),
      y: coordinate(seat.style.top, centerY),
    }));
    const circleX = coordinates.reduce((sum, point) => sum + point.x, 0) / count;
    const circleY = coordinates.reduce((sum, point) => sum + point.y, 0) / count;
    const points = coordinates.map(point => ({ x: point.x - circleX, y: point.y - circleY }));
    const radii = points.map(point => Math.hypot(point.x, point.y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(.001);
    const angles = points.map(point => {
      const angle = Math.atan2(point.x, -point.y);
      return Math.abs(angle) < .000001 ? 0 : (angle + Math.PI * 2) % (Math.PI * 2);
    });
    expect(points[0]!.x).toBeCloseTo(0);
    expect(points[0]!.y).toBeLessThan(0);
    for (let index = 1; index < count; index++) {
      expect(angles[index]! - angles[index - 1]!).toBeCloseTo(Math.PI * 2 / count);
    }
  },
);

it('leaves the middle empty and removes the decorative circular tracks', () => {
  const { container } = renderRing();
  expect(container.querySelector('.seat-ring__orbit')).toBeNull();
  expect(container.querySelector('.seat-ring__center')).toBeNull();
});

it.each([[732, 571], [600, 480], [717, 533], [297, 355], [340, 420], [500, 320], [308, 306]])(
  'fits every supported player count inside %i × %i without a scroll canvas', (width, height) => {
  for (let count = 5; count <= 15; count++) {
    const layout = circularSeatLayout(count, width, height);
    expect(layout.width).toBeLessThanOrEqual(width);
    expect(layout.height).toBeLessThanOrEqual(height);
    expect(layout.seatSize).toBeGreaterThan(0);
    expect(layout.nameFont).toBeGreaterThanOrEqual(12);
    for (let index = 0; index < count; index++) {
      const point = layout.positions[index]!;
      expect(point.x - layout.seatSize / 2).toBeGreaterThanOrEqual(0);
      expect(point.x + layout.seatSize / 2).toBeLessThanOrEqual(layout.width);
      expect(point.y - layout.seatSize / 2).toBeGreaterThanOrEqual(0);
      expect(point.y + layout.seatSize / 2).toBeLessThanOrEqual(layout.height);
      expect(point.labelX).toBeGreaterThanOrEqual(0);
      expect(point.labelY).toBeGreaterThanOrEqual(0);
      expect(point.labelX + layout.labelWidth).toBeLessThanOrEqual(width);
      expect(point.labelY + layout.labelHeight).toBeLessThanOrEqual(height);
      for (const seat of layout.positions) {
        const dx = seat.x - Math.max(point.labelX, Math.min(seat.x, point.labelX + layout.labelWidth));
        const dy = seat.y - Math.max(point.labelY, Math.min(seat.y, point.labelY + layout.labelHeight));
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(layout.seatSize / 2 + 2.9);
      }
      for (let other = index + 1; other < count; other++) {
        const neighbor = layout.positions[other]!;
        expect(Math.hypot(point.x - neighbor.x, point.y - neighbor.y)).toBeGreaterThanOrEqual(layout.seatSize + 3.9);
        const overlapWidth = Math.min(point.labelX + layout.labelWidth, neighbor.labelX + layout.labelWidth) - Math.max(point.labelX, neighbor.labelX);
        const overlapHeight = Math.min(point.labelY + layout.labelHeight, neighbor.labelY + layout.labelHeight) - Math.max(point.labelY, neighbor.labelY);
        expect(overlapWidth <= 0 || overlapHeight <= 0).toBe(true);
      }
    }
  }
});

it('uses larger seats for a sparse desktop table and compacts a full table', () => {
  expect(circularSeatLayout(7, 732, 571).seatSize).toBeGreaterThanOrEqual(96);
  expect(circularSeatLayout(15, 732, 571).seatSize).toBeLessThan(circularSeatLayout(7, 732, 571).seatSize);
});

it.each(Array.from({ length: 11 }, (_, index) => index + 5))('keeps names and roles centered below all %i seats while filling the remaining space', count => {
  for (const [width, height] of [[762, 640], [762, 470], [762, 800], [1000, 660], [308, 306]] as const) {
    const layout = circularSeatLayout(count, width, height);
    for (const point of layout.positions) {
      expect(point.labelY - (point.y + layout.seatSize / 2)).toBeCloseTo(4);
      expect(point.labelX + layout.labelWidth / 2).toBeCloseTo(point.x);
    }
    const xs = layout.positions.map(point => point.x);
    const ys = layout.positions.map(point => point.y);
    const rangeX = Math.max(...xs) - Math.min(...xs);
    const rangeY = Math.max(...ys) - Math.min(...ys);
    const possibleScale = Math.min((width - Math.max(layout.seatSize, layout.labelWidth) - 16) / rangeX, (height - layout.seatSize - layout.labelHeight - 4 - 16) / rangeY);
    expect(rangeY, `${count} seats in ${width} × ${height}`).toBeGreaterThanOrEqual(rangeY * possibleScale - 1);
  }
});

it('preserves readable name and role text when fixed bottom labels require smaller mobile seats', () => {
  const layout = circularSeatLayout(15, 308, 306);
  expect(layout.seatSize).toBeGreaterThanOrEqual(12);
  expect(layout.nameFont).toBeGreaterThanOrEqual(12);
  expect(layout.roleFont).toBeGreaterThanOrEqual(12);
});

it('does not offer a horizontal scrolling view for a full narrow table', () => {
  viewport = { width: 297, height: 355 };
  const { container, queryByText } = renderRing(15);
  expect(queryByText('左右滑动查看全部座位')).toBeNull();
  expect(container.querySelector('.seat-ring-viewport')?.hasAttribute('tabindex')).toBe(false);
});

it('switches role portraits to player avatars, falls back to a default person, and restores roles', () => {
  const snapshot = drunkGame();
  snapshot.seats[0]!.avatar = '/player-photo.webp';
  function Table() {
    const [avatars, setAvatars] = useState(false);
    return <><SeatDisplaySettings avatars={avatars} onAvatarsChange={setAvatars} seatView={null} seatCount={snapshot.seats.length} onSeatViewChange={() => {}} /><SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} avatars={avatars} /></>;
  }
  render(<Table />);
  const seat = screen.getByRole('button', { name: /^1号，/ });
  const roleImage = seat.querySelector('img')?.getAttribute('src');
  expect(roleImage).toContain('/char-avatar/');
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  const toggle = screen.getByRole('switch', { name: '显示玩家头像' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  const avatar = seat.querySelector('img')!;
  expect(avatar.getAttribute('src')).toBe('/player-photo.webp');
  expect(document.querySelectorAll('.seat-position > .game-seat .seat-avatar-default')).toHaveLength(snapshot.seats.length - 1);
  fireEvent.error(avatar);
  expect(seat.querySelector('img')).toBeNull();
  expect(seat.querySelector('.seat-avatar-default')).toBeTruthy();
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(seat.querySelector('img')?.getAttribute('src')).toBe(roleImage);
  expect(document.querySelectorAll('.seat-avatar-default')).toHaveLength(0);
});

it('renders an empty connecting projection without recursive layout',()=>{expect(circularSeatLayout(0,500,600).positions).toEqual([]);});
