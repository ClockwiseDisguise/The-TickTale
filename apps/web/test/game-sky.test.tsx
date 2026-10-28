// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameSky, useSkyPhase } from '../src/features/game/GameSky';
import { GameRoom } from '../src/features/game/GameRoom';
import * as demo from '../src/features/game/demoAdapter';
import type { Phase } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); });
function Scene({ phase }: { phase: Phase }) {
  const sky = useSkyPhase(phase);
  return <main data-sky={sky}><GameSky /><button>对局操作</button></main>;
}

it('follows game phases while keeping the last sky at settlement and preserving controls', () => {
  const view = render(<Scene phase="night" />);
  const controls = screen.getByRole('button', { name: '对局操作' });
  expect(screen.getByRole('main').dataset.sky).toBe('night');
  view.rerender(<Scene phase="finished" />);
  expect(screen.getByRole('main').dataset.sky).toBe('night');
  view.rerender(<Scene phase="setup" />);
  expect(screen.getByRole('main').dataset.sky).toBe('day');
  view.rerender(<Scene phase="night" />);
  view.rerender(<Scene phase="day" />);
  expect(screen.getByRole('main').dataset.sky).toBe('day');
  view.rerender(<Scene phase="finished" />);
  expect(screen.getByRole('main').dataset.sky).toBe('day');
  expect(screen.getByRole('button', { name: '对局操作' })).toBe(controls);
  expect(screen.queryByRole('img')).toBeNull();
});

it('previews both skies beside the room title without changing the actual night action', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const room: RoomEntry = { id: 'sky-toggle', title: '暗流涌动', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'sky-player', username: 'player', displayName: '旅人', email: '', createdAt: 1 } };
  const adapter = demo.createDemoAdapter(room);
  vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(adapter);
  const original = adapter.getSnapshot();
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  const toggle = screen.getByRole('button', { name: '切换昼夜背景（演示）' });
  const root = document.querySelector('.game-app')!;
  expect(toggle.parentElement?.querySelector('h1')?.textContent).toBe('暗流涌动');
  expect(document.querySelector('.local-demo-banner')).toBeNull();
  expect(root.getAttribute('data-sky')).toBe('night');
  fireEvent.click(toggle);
  expect(root.getAttribute('data-sky')).toBe('day');
  fireEvent.click(toggle);
  expect(root.getAttribute('data-sky')).toBe('night');
  expect(adapter.getSnapshot()).toBe(original);
});
