// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DealCards } from '../../src/features/game/deal/DealCards';
import { roleById } from '../../src/shared/roles/catalog';
import type { Seat } from '../../src/features/game/model';

const seats: Seat[] = [
  { id: 's1', number: 1, playerId: 'p1', name: '玩家1', online: true, alive: true, deadVoteUsed: false },
  { id: 's2', number: 2, playerId: 'p2', name: '玩家2', online: true, alive: true, deadVoteUsed: false },
  { id: 's3', number: 3, online: true, alive: true, deadVoteUsed: false },
];

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {},
  }));
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps the identity hidden until the card is flipped, then continues', async () => {
  const role = roleById('Washerwoman')!;
  const onDone = vi.fn();
  render(<DealCards role={role} faction="good" selfSeatId="s1" seats={seats} onDone={onDone} />);

  const card = screen.getByRole('button', { name: '翻开你的身份牌' }) as HTMLButtonElement;
  await waitFor(() => expect(card.disabled).toBe(false));
  expect(screen.queryByRole('button', { name: `你的身份：${role.name}` })).toBeNull();
  expect(screen.queryByRole('button', { name: '继续' })).toBeNull();

  fireEvent.click(card);
  const revealed = screen.getByRole('button', { name: `你的身份：${role.name}` });
  expect(onDone).not.toHaveBeenCalled();
  fireEvent.click(revealed);
  expect(onDone).toHaveBeenCalledTimes(1);
});
