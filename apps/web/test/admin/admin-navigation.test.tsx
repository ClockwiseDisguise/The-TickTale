// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminNavigation, type AdminTab } from '../../src/features/admin/AdminNavigation';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function Navigation() {
  const [tab, setTab] = useState<AdminTab>('accounts');
  return <AdminNavigation tab={tab} onChange={setTab} />;
}

function layout() {
  const geometry = { top: 100, height: 40 };
  const positions: Record<string, number> = { accounts: 24, invitations: 64, rooms: 144, status: 504 };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const id = this.id.replace('admin-tab-', '');
    return { x: 0, y: geometry.top + (positions[id] ?? 0), top: geometry.top + (positions[id] ?? 0), left: 0,
      bottom: geometry.top + (positions[id] ?? 0) + geometry.height, right: 168, width: 168, height: geometry.height,
      toJSON() {} } as DOMRect;
  });
  return geometry;
}

it('moves one selection rail across groups while preserving keyboard tab selection', () => {
  layout();
  const view = render(<Navigation />);
  const marker = view.container.querySelector<HTMLElement>('.admin-navigation__indicator');
  expect(marker).not.toBeNull();
  expect(marker?.style.transform).toBe('translate(0px, 30px)');
  fireEvent.click(screen.getByRole('tab', { name: '邀请注册' }));
  expect(marker?.style.transform).toBe('translate(0px, 70px)');
  fireEvent.keyDown(screen.getByRole('tab', { name: '邀请注册' }), { key: 'ArrowDown' });
  const rooms = screen.getByRole('tab', { name: '房间管理' });
  expect(rooms.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(rooms);
  expect(marker?.style.transform).toBe('translate(0px, 150px)');
  expect(view.container.querySelectorAll('.admin-navigation__indicator')).toHaveLength(1);
});

it('keeps the rail aligned when the navigation moves and a row grows', () => {
  const geometry = layout();
  const view = render(<Navigation />);
  const marker = view.container.querySelector<HTMLElement>('.admin-navigation__indicator');
  expect(marker?.style.height).toBe('28px');
  geometry.top = 260;
  geometry.height = 64;
  act(() => { window.dispatchEvent(new Event('resize')); });
  expect(marker?.style.transform).toBe('translate(0px, 30px)');
  expect(marker?.style.height).toBe('52px');
});
