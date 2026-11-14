// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GameSky, useSkyPhase } from '../../src/features/game/room/GameSky';
import type { Phase } from '../../src/features/game/model';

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
