// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AdminNavigation, adminTabFromHash, type AdminTab } from '../../src/features/admin/AdminNavigation';

afterEach(cleanup);

function Navigation() {
  const [tab, setTab] = useState<AdminTab>('accounts');
  return <AdminNavigation tab={tab} onChange={setTab} />;
}

it('selects management tabs by click and keyboard', () => {
  render(<Navigation />);
  expect(screen.queryByRole('tab', { name: '邀请注册' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '账号管理' }));
  expect(screen.getByRole('tab', { name: '账号管理' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.keyDown(screen.getByRole('tab', { name: '账号管理' }), { key: 'ArrowDown' });
  const admission = screen.getByRole('tab', { name: '注册准入' });
  expect(admission.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(admission);
  fireEvent.keyDown(admission, { key: 'ArrowDown' });
  const rooms = screen.getByRole('tab', { name: '房间管理' });
  expect(rooms.getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(rooms);
});

it('resolves the admission tab from the admin hash', () => {
  expect(adminTabFromHash('#admin/admission')).toBe('admission');
  expect(adminTabFromHash('#admin/unknown')).toBeUndefined();
});

it('resolves no tab when the admin hash carries no segment', () => {
  expect(adminTabFromHash('#admin')).toBeUndefined();
});

it('ignores the query string when resolving the admin hash', () => {
  expect(adminTabFromHash('#admin/admission?x=1')).toBe('admission');
});
