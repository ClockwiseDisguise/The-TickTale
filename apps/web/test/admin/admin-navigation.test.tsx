// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AdminNavigation, type AdminTab } from '../../src/features/admin/AdminNavigation';

afterEach(cleanup);

function Navigation() {
  const [tab, setTab] = useState<AdminTab>('accounts');
  return <AdminNavigation tab={tab} onChange={setTab} />;
}

it('selects management tabs by click and keyboard', () => {
  render(<Navigation />);
  fireEvent.click(screen.getByRole('tab', { name: '邀请注册' }));
  expect(screen.getByRole('tab', { name: '邀请注册' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(screen.getByRole('tab', { name: '邀请注册' }), { key: 'ArrowDown' });
  const rooms = screen.getByRole('tab', { name: '房间管理' });
  expect(rooms.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(rooms);
});
