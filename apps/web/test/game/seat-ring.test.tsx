// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';
import { SeatDisplaySettings } from '../../src/features/game/seats/SeatDisplaySettings';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { circularSeatLayout } from '../../src/features/game/seats/seatLayout';
import { isStoryteller } from '../../src/features/game/model';

describe('seat ring', () => {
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

  it('keeps the 20-seat desktop perimeter clockwise and picks the player in the inserted seat', () => {
    viewport = { width: 780, height: 650 };
    const snapshot = hostSnapshot();
    const order = [1, 2, 16, 17, 3, 4, 5, 18, 6, 7, 8, 9, 19, 10, 11, 12, 13, 20, 14, 15];
    snapshot.seats = order.map(number => ({ ...snapshot.seats[0]!, number, id: 's' + number }));
    const onChoose = vi.fn();
    const selection = { kind: 'players' as const, count: 1, eligible: ['s16'], selected: [], title: '选人', complete() {} };
    const { container } = render(<SeatRing compact={false} snapshot={snapshot} selection={selection}
      onChoose={onChoose} onSeat={() => {}} onManage={() => {}} now={0} />);
    const rows = new Map<string, HTMLElement[]>();
    for (const seat of container.querySelectorAll<HTMLElement>('.seat-position')) {
      const y = seat.style.top;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y)!.push(seat);
    }
    const grid = [...rows.values()].map(row => row.sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left)));
    expect(grid.map(row => row.map(el => el.dataset.seatId))).toEqual([
      ['s20', 's14', 's15', 's1', 's2', 's16'], ['s13', 's17'], ['s12', 's3'], ['s11', 's4'], ['s10', 's5'],
      ['s19', 's9', 's8', 's7', 's6', 's18'],
    ]);
    fireEvent.click(grid[0]![5]!.querySelector('.game-seat')!);
    expect(onChoose).toHaveBeenCalledWith('s16');
  });

  it.each([
    { count: 14, pairs: [[14, 1], [13, 2], [12, 3], [11, 4], [10, 5], [9, 6], [8, 7]] },
    { count: 15, pairs: [[15, 2], [14, 3], [13, 4], [12, 5], [11, 6], [10, 7], [9, 8]] },
  ])('arranges $count seats clockwise around the long table', ({ count, pairs }) => {
    const { container } = renderRing(count);
    const seats = Array.from(container.querySelectorAll<HTMLElement>('.seat-position'));
    const seatAt = (side: string, row: number) => seats.findIndex(seat => seat.dataset.tableSide === side && seat.style.gridRow === String(row)) + 1;
    const firstRow = count === 14 ? 1 : 2;
    if (count === 15) expect(seatAt('center', 1)).toBe(1);
    expect(pairs.map((_, i) => [seatAt('left', firstRow + i), seatAt('right', firstRow + i)])).toEqual(pairs);
  });

  it('keeps the long table and its seat actions while picking players', () => {
    const props = { snapshot: hostSnapshot(), seatView: 'list' as const, onChoose: vi.fn(), onSeat() {}, onManage() {}, onSeatViewChange: vi.fn(), now: 0 };
    const selection = { kind: 'players' as const, count: 1, eligible: ['s2'], selected: [], title: '选择玩家', complete() {} };
    const view = render(<SeatRing {...props} selection={selection} />);
    expect(view.container.querySelector('.table-view--mobile-list')).toBeTruthy();
    expect(screen.getByRole('button', { name: '长桌', pressed: true })).toBeTruthy();
    expect(view.container.querySelectorAll('.game-seat--eligible')).toHaveLength(1);
    fireEvent.click(view.container.querySelector('.game-seat--eligible')!);
    expect(props.onChoose).toHaveBeenCalledWith('s2');
    view.rerender(<SeatRing {...props} selection={null} />);
    expect(view.container.querySelector('.table-view--mobile-list')).toBeTruthy();
  });

  it('offers a mobile long table for crowded rooms and preserves seat actions when switching', () => {
    const snapshot = hostSnapshot();
    snapshot.seats = Array.from({ length: 15 }, (_, index) => ({
      ...snapshot.seats[index % 7]!, id: `seat-${index}`, number: index + 1, name: `玩家${index + 1}`,
    }));
    function Table() {
      const [seatView, setSeatView] = useState<'circle' | 'list' | null>(null);
      return <><SeatDisplaySettings avatars onAvatarsChange={() => {}} /><SeatRing snapshot={snapshot} seatView={seatView} onSeatViewChange={setSeatView} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} /></>;
    }
    const { container } = render(<Table />);
    expect(container.querySelector('.table-view--mobile-list')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '菜单' }));
    const menu = within(screen.getByRole('group', { name: '房间选项' }));
    expect(menu.queryByRole('button', { name: /圆桌|方桌|长桌/ })).toBeNull();
    expect(menu.queryByRole('heading', { name: '显示' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '菜单' }));
    const layout = within(screen.getByRole('group', { name: '座位布局快捷切换' }));
    fireEvent.click(layout.getByRole('button', { name: '圆桌' }));
    expect(container.querySelector('.table-view--mobile-list')).toBeNull();
    fireEvent.click(layout.getByRole('button', { name: '长桌' }));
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
    const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [{ seat: 1, id: 'ability', prompt: '炼金术士能力', candidates: ['Baron'], value: 'Baron', optional: true }] });
    snapshot.secretSeats[0] = { id: 's1', presetRole: 'Alchemist', trueFaction: 'good', drunk: false, poisoned: false };
    const change = vi.fn();
    const props = { snapshot, selection: null, onChoose() {}, onSeat() {}, onManage() {}, onPerceivedRole: change, now: 0 };
    const view = render(<SeatRing {...props} />);
    const marker = screen.getByRole('button', { name: '设置1号炼金术士能力' });
    expect(marker.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Baron.webp');
    fireEvent.click(marker);
    expect(change).toHaveBeenCalledWith(snapshot.seats[0]);
    view.rerender(<SeatRing {...props} snapshot={{ ...snapshot, setupChoices: [] }} />);
    expect(screen.queryByRole('button', { name: '设置1号炼金术士能力' })).toBeNull();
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

  it.each([[732, 571], [600, 480], [717, 533], [297, 355], [340, 420], [500, 320], [308, 306]])(
    'fits every supported player count inside %i × %i without a scroll canvas', (width, height) => {
    for (let count = 5; count <= 15; count++) {
      const layout = circularSeatLayout(count, width, height);
      expect(layout.width).toBeLessThanOrEqual(width);
      expect(layout.height).toBeLessThanOrEqual(height);
      expect(layout.seatSize).toBeGreaterThan(0);
      expect(layout.nameFont).toBeGreaterThanOrEqual(12);
      const cx = layout.positions.reduce((sum, p) => sum + p.x, 0) / count;
      const cy = layout.positions.reduce((sum, p) => sum + p.y, 0) / count;
      expect(layout.numberRadius).toBeGreaterThan(0);
      for (let index = 0; index < count; index++) {
        const point = layout.positions[index]!;
        const seatRadius = Math.hypot(point.x - cx, point.y - cy);
        expect(layout.numberRadius).toBeLessThan(seatRadius - layout.seatSize / 2);
        expect(Math.hypot(point.numberX - cx, point.numberY - cy)).toBeCloseTo(layout.numberRadius);
        expect(Math.hypot(point.x - point.numberX, point.y - point.numberY)).toBeCloseTo(seatRadius - layout.numberRadius);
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

  it.each([
    [5, 350, 540, 88],
    [7, 696, 440, 80],
    [6, 500, 490, 108],
  ])('preserves the original %i-seat diameter at %i × %i when fitting the number ring', (count, width, height, diameter) => {
    expect(circularSeatLayout(count, width, height).seatSize).toBe(diameter);
  });

  it('preserves readable name and role text when fixed bottom labels require smaller mobile seats', () => {
    const layout = circularSeatLayout(15, 308, 306);
    expect(layout.seatSize).toBeGreaterThanOrEqual(12);
    expect(layout.nameFont).toBeGreaterThanOrEqual(12);
    expect(layout.roleFont).toBeGreaterThanOrEqual(12);
  });

  it('手机圆桌在 9–12 人时逐档收窄昵称，给头像保留可点选空间', () => {
    const layouts = [9, 10, 11, 12].map(count => circularSeatLayout(count, 370, 582, true));
    for (const [index, layout] of layouts.entries()) {
      expect(layout.seatSize).toBeGreaterThanOrEqual(44);
      expect(layout.nameFont).toBeGreaterThanOrEqual(11);
      if (index) expect(layout.nameFont).toBeLessThan(layouts[index - 1]!.nameFont);
    }
  });

  it('只公开一个魔典座位时仍有有效坐标', () => {
    const layout = circularSeatLayout(1, 370, 582, true);
    expect(layout.positions).toHaveLength(1);
    expect(Object.values(layout.positions[0]!).every(Number.isFinite)).toBe(true);
  });

  it('fits a 20-seat grimoire when measuring its narrow list or switching back to the circle', () => {
    for (const height of [310, 600]) {
      const layout = circularSeatLayout(20, 284, height, true);
      expect(layout.positions).toHaveLength(20);
      expect(layout.center.x).toBeCloseTo(142);
      for (const { labelX, labelY } of layout.positions) {
        expect(labelX).toBeGreaterThanOrEqual(0);
        expect(labelX + layout.labelWidth).toBeLessThanOrEqual(284);
        expect(labelY).toBeGreaterThanOrEqual(0);
        expect(labelY + layout.labelHeight).toBeLessThanOrEqual(height);
      }
    }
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
      return <><SeatDisplaySettings avatars={avatars} onAvatarsChange={setAvatars} /><SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} avatars={avatars} /></>;
    }
    render(<Table />);
    const seat = screen.getByRole('button', { name: /^1号，/ });
    const roleImage = seat.querySelector('img')?.getAttribute('src');
    expect(roleImage).toContain('/char-avatar/');
    fireEvent.click(screen.getByRole('button', { name: '菜单' }));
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
});

describe('death and revival', () => {
  beforeEach(() => {
    sessionStorage.clear();
    mockResizeObserver();
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each(['player', 'storyteller'] as const)('keeps death and revival accessible without a shroud for %s', viewer => {
    const snapshot = viewer === 'storyteller' ? hostSnapshot({phase:'day'}) : playerSnapshot({phase:'day'});
    const onSeat = vi.fn();
    const props = { selection: null, onChoose() {}, onSeat, onManage() {}, now: Date.now() };
    const { rerender } = render(<SeatRing {...props} snapshot={snapshot} />);
    expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
    const dead = { ...snapshot, seats: snapshot.seats.map(seat => seat.id === 's2' ? { ...seat, alive: false } : seat) };
    rerender(<SeatRing {...props} snapshot={dead} />);
    const seat = screen.getByRole('button', { name: /^2号，.*死亡/ });
    expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
    fireEvent.click(seat);
    expect(onSeat).toHaveBeenCalledWith(expect.objectContaining({ id: 's2', alive: false }));
    rerender(<SeatRing {...props} snapshot={snapshot} />);
    expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
  });

  it('keeps a dead player’s hand and final ballot visible without a shroud', () => {
    const snapshot = hostSnapshot({ phase:'day', dayStage:'vote', nomination:{actorId:'s2',targetId:'s7',order:['s1','s2'],cursor:0,votes:{},hands:{s1:{raised:true,useDeadVote:true}}} });
    snapshot.seats[0]!.alive=false;
    const props = { selection: null, onChoose() {}, onSeat() {}, onManage() {}, now: Date.now() };
    const { rerender } = render(<SeatRing {...props} snapshot={snapshot} />);
    const seat = screen.getByRole('button', { name: /^1号，.*死亡/ });
    expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
    expect(within(seat).getByRole('img', { name: '已举手，尚未确认' })).toBeTruthy();
    snapshot.nomination = { ...snapshot.nomination!, cursor:1, votes:{s1:true} };
    rerender(<SeatRing {...props} snapshot={snapshot} />);
    expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
    expect(within(seat).getByRole('img', { name: '已确认：举手' })).toBeTruthy();
  });
});
