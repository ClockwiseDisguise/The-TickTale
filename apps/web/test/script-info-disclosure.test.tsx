// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScriptInfo } from '../src/features/game/StaticPanels';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import type { Selection } from '../src/features/game/StaticPanels';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'script-disclosure', title: '剧本栏目', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'script-player', username: 'script', displayName: '玩家', email: '', createdAt: 1 } };
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('keeps role content mounted for the exit transition while removing it from navigation', () => {
  render(<ScriptInfo snapshot={createDemoAdapter(room).getSnapshot()} selection={null} choose={() => {}} />);
  const heading = screen.getByRole('button', { name: /^镇民/ });
  const character = screen.getByRole('button', { name: /^洗衣妇：/ });
  const contentId = heading.getAttribute('aria-controls');
  expect(contentId).toBeTruthy();
  fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('false');
  expect(character.isConnected).toBe(true);
  expect(document.getElementById(contentId!)?.hasAttribute('inert')).toBe(true);
  expect(screen.queryByRole('button', { name: /^洗衣妇：/ })).toBeNull();
  fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: /^洗衣妇：/ })).toBe(character);
  expect(document.getElementById(contentId!)?.hasAttribute('inert')).toBe(false);
});

it('keeps the last toggle authoritative and preserves role-selection permissions after reopening', () => {
  let chosen: string | undefined;
  const selection: Selection = { kind: 'roles', count: 1, eligible: ['Washerwoman'], selected: [], title: '选择角色', complete() {} };
  render(<ScriptInfo snapshot={createDemoAdapter(room).getSnapshot()} selection={selection} choose={id => { chosen = id; }} />);
  const heading = screen.getByRole('button', { name: /^镇民/ });
  for (let index = 0; index < 4; index++) fireEvent.click(heading);
  expect(heading.getAttribute('aria-expanded')).toBe('true');
  const unavailable = screen.getByRole('button', { name: /^共情者：/ }) as HTMLButtonElement;
  expect(unavailable.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(chosen).toBe('Washerwoman');
});
