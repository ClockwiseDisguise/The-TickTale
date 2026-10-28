// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ActionCard } from '../src/features/game/ActionCard';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { roleById } from '../src/features/game/catalog';
import type { RoomEntry } from '../src/shared/types';

afterEach(() => { cleanup(); sessionStorage.clear(); });

it('keeps the alternate ability visible when a player tries another demo interaction', () => {
  const room: RoomEntry = { id: 'action-context', title: '行动说明测试', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'action-context-user', username: 'tester', displayName: '旅人', email: 'test@example.test', createdAt: 1 } };
  const adapter = createDemoAdapter(room);
  adapter.dispatch({ type: 'demoMode', id: 'M4' });
  const snapshot = adapter.getSnapshot();
  expect(snapshot.myRole?.roleId).toBe('Fortuneteller');
  expect(snapshot.myAction?.roleId).toBe('Courtier');
  render(<ActionCard action={snapshot.myAction!} snapshot={snapshot} host={false} begin={() => {}} send={() => true} now={Date.now()} />);
  expect(screen.getByRole('heading', { name: '侍臣' })).toBeTruthy();
  expect(screen.getByText(roleById('Courtier')!.text)).toBeTruthy();
});
