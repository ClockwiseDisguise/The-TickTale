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

it('renders each seat from its frozen card back and falls back to the built-in art', async () => {
  const gold = { id: 'gold', name: '鎏金', url: '/api/card-backs/gold/0123456789abcdef.png', width: 300, height: 420, disabled: false };
  const dusk = { id: 'dusk', name: '暮色', url: '/api/card-backs/dusk/fedcba9876543210.webp', width: 404, height: 698, disabled: false };
  const old = { id: 'old', name: '旧版', url: '/api/card-backs/old/aaaabbbbccccdddd.png', width: 400, height: 600, disabled: true };
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ cardBacks: [gold, dusk, old] })));
  const seated: Seat[] = [
    { id: 's1', number: 1, playerId: 'p1', cardBackId: 'gold', name: '玩家1', online: true, alive: true, deadVoteUsed: false },
    { id: 's2', number: 2, playerId: 'p2', cardBackId: 'dusk', name: '玩家2', online: true, alive: true, deadVoteUsed: false },
    { id: 's3', number: 3, playerId: 'p3', cardBackId: 'old', name: '玩家3', online: true, alive: true, deadVoteUsed: false },
    { id: 's4', number: 4, playerId: 'p4', cardBackId: 'missing', name: '玩家4', online: true, alive: true, deadVoteUsed: false },
    { id: 's5', number: 5, playerId: 'p5', name: '玩家5', online: true, alive: true, deadVoteUsed: false },
  ];
  render(<DealCards role={roleById('Washerwoman')!} faction="good" selfSeatId="s1" seats={seated} onDone={() => {}} />);

  const seatBack = (id: string) => document.querySelector(`.deal-card--other[data-deal-seat="${id}"] img`)?.getAttribute('src');
  await waitFor(() => expect(seatBack('s2')).toBe(dusk.url));
  expect(seatBack('s3')).toBe(old.url);
  expect(seatBack('s4')).toBe('/card-back/1.webp');
  expect(seatBack('s5')).toBe('/card-back/1.webp');
  expect(document.querySelector('.deal-card--self .deal-card__back img')?.getAttribute('src')).toBe(gold.url);

  const deck = Array.from(document.querySelectorAll('.deal-deck__card img')).map(image => image.getAttribute('src'));
  expect(deck).toEqual(['/card-back/1.webp', old.url, dusk.url]);
  expect((document.querySelector('.deal-card--self') as HTMLElement).style.aspectRatio).toBe('300 / 420');
});
