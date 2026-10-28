// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { SeatRing } from '../src/features/game/StaticPanels';
import { circularSeatLayout } from '../src/features/game/seatLayout';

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
  const snapshot = createDemoAdapter({
    id: 'circle-test', title: '圆形座位', viewer: 'storyteller', mode: 'preview', scenario: 'night', demo: true,
    profile: { id: 'circle-user', username: 'tester', displayName: '旅人', email: '', createdAt: 0 },
  }).getSnapshot();
  snapshot.seats = Array.from({ length: count }, (_, index) => ({
    ...snapshot.seats[index % 7]!, id: `seat-${index}`, number: index + 1, name: `玩家${index + 1}`,
  }));
  return render(<SeatRing snapshot={snapshot} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} />);
}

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

it.each([[732, 571], [600, 480], [717, 533], [297, 355], [340, 420], [500, 320]])(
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

it('does not offer a horizontal scrolling view for a full narrow table', () => {
  viewport = { width: 297, height: 355 };
  const { container, queryByText } = renderRing(15);
  expect(queryByText('左右滑动查看全部座位')).toBeNull();
  expect(container.querySelector('.seat-ring-viewport')?.hasAttribute('tabindex')).toBe(false);
});
