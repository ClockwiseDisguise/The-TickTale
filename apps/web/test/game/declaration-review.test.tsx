// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

const review = { id: 'review-1', actor: 1, day: 1, claim: { type: 'statement' as const, text: '我认为三号是恶魔。' } };
const title = '公开声明审核';
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function openRoom(initial: RoomSnapshot, onDeclarationAdjudicate?: () => void) {
  const store = snapshotStore(initial);
  const props = { room: { ...room, viewer: initial.viewer }, adapterFactory: () => store.adapter, onLeave() {}, onProfile() {}, onDeclarationAdjudicate };
  const mount = () => render(<GameRoom {...props} />);
  const view = mount();
  return { ...store, view, mount, update: (next: RoomSnapshot) => act(() => store.replace(next)) };
}

it.each([true, false])('lets the storyteller allow or block the current private declaration (allow=%s)', allow => {
  const game = openRoom(hostSnapshot({ phase: 'day', pendingDeclarationReview: review }));
  const dialog = screen.getByRole('dialog', { name: title });
  expect(dialog.textContent).toContain(review.claim.text);
  expect(dialog.textContent).toContain('玩家1');
  expect(within(dialog).queryByRole('button', { name: '关闭弹窗' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: allow ? '允许' : '拦截' }));
  expect(game.commands).toEqual([{ type: 'reviewDeclaration', id: 'review-1', actorId: '1', value: 1, yes: allow }]);
  expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
});

it('keeps the author waiting, acknowledges a block across refresh, and preserves the used daily chance', () => {
  const state = playerSnapshot({ phase: 'day', gameId: 'review-game', pendingDeclarationReview: review, declarationUsedToday: true });
  const game = openRoom(state);
  const waiting = screen.getByRole('dialog', { name: title });
  expect(waiting.textContent).toContain('等待说书人审核');
  expect(within(waiting).queryByRole('button', { name: '允许' })).toBeNull();
  expect(within(waiting).queryByRole('button', { name: '继续' })).toBeNull();
  const blocked = { ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: false } };
  game.update(blocked);
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('已被说书人拦截');
  fireEvent.click(within(screen.getByRole('dialog', { name: title })).getByRole('button', { name: '继续' }));
  game.view.unmount(); game.mount();
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '公开声明' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '以猎手身份发动声明' }).disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: '声明内容' }), { target: { value: '另一则声明' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发表声明' }).disabled).toBe(true);
});

it('lets the author acknowledge approved text while another player never sees private review details', () => {
  const state = playerSnapshot({ phase: 'day', pendingDeclarationReview: review });
  const game = openRoom(state);
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: true } });
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('已获说书人允许');
  fireEvent.click(within(screen.getByRole('dialog', { name: title })).getByRole('button', { name: '继续' }));
  game.update({ ...state, selfSeatId: 's2' });
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  expect(document.body.textContent).not.toContain(review.claim.text);
});

it('hands approved Slayer review directly to the existing public ceremony', () => {
  const slayer = { ...review, claim: { type: 'slayer' as const, target: 3, intentId: review.id } };
  const state = playerSnapshot({ phase: 'day', pendingDeclarationReview: slayer });
  const game = openRoom(state);
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('猎手');
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: true },
    pendingDeclaration: { actor: 1, target: 3, ability: 'slayer', intentId: review.id } });
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  expect(screen.getByRole('dialog', { name: '发生公开声明！' }).textContent).toContain('猎手');
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: true },
    declarationResult: { actor: 1, target: 3, ability: 'slayer', intentId: review.id, text: '没有发生任何事' } });
  fireEvent.click(within(screen.getByRole('dialog', { name: '发生公开声明！' })).getByRole('button', { name: '继续' }));
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
});

it('prioritizes a new pending review over the storyteller previous outcome', () => {
  openRoom(hostSnapshot({ phase: 'day', pendingDeclarationReview: { ...review, id: 'next-review', actor: 2 },
    declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: false } }));
  const dialog = screen.getByRole('dialog', { name: title });
  expect(dialog.textContent).toContain('玩家2');
  expect(within(dialog).getByRole('button', { name: '允许' })).toBeTruthy();
  expect(within(dialog).queryByRole('button', { name: '继续' })).toBeNull();
});

it('lets a simulation author switch to the storyteller to review the waiting declaration', () => {
  const onAdjudicate = vi.fn();
  openRoom(playerSnapshot({ phase: 'day', pendingDeclarationReview: review }), onAdjudicate);
  fireEvent.click(within(screen.getByRole('dialog', { name: title })).getByRole('button', { name: '前往说书人审核' }));
  expect(onAdjudicate).toHaveBeenCalledOnce();
});

it('unlocks an unconfirmed storyteller review after reconnecting to the same authoritative pending review', () => {
  const state = hostSnapshot({ phase: 'day', pendingDeclarationReview: review });
  const game = openRoom(state);
  const allow = () => within(screen.getByRole('dialog', { name: title })).getByRole<HTMLButtonElement>('button', { name: '允许' });
  fireEvent.click(allow());
  expect(allow().disabled).toBe(true);
  game.update({ ...state, network: { ...state.network, connection: 'disconnected' } });
  expect(allow().disabled).toBe(true);
  game.update({ ...state, network: { ...state.network, connection: 'connected' } });
  expect(allow().disabled).toBe(false);
  fireEvent.click(allow());
  expect(game.commands).toHaveLength(2);
});

it('locks both declaration types behind the same retry and keeps a text retry stable after refresh', () => {
  const snapshot = playerSnapshot({ phase: 'day', gameId: 'retry-review' });
  const send = vi.fn((_command: Command) => true);
  const props = { snapshot, room, send, begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  fireEvent.change(screen.getByRole('textbox', { name: '声明内容' }), { target: { value: '我的公开声明' } });
  fireEvent.click(screen.getByRole('button', { name: '发表声明' }));
  expect(send.mock.calls[0]?.[0]).toMatchObject({ type: 'publicClaim', text: '我的公开声明', intentId: expect.any(String) });
  expect(screen.queryByRole('button', { name: '以猎手身份发动声明' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发表声明' }).disabled).toBe(true);
  const command = send.mock.calls[0]![0];
  view.unmount(); render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重试同一声明' }));
  expect(send.mock.calls.at(-1)?.[0]).toEqual(command);
});

it('drops a previous day retry and enables a fresh daily chance', () => {
  const snapshot = playerSnapshot({ phase: 'day', gameId: 'daily-review' });
  const props = { snapshot, room, send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  fireEvent.change(screen.getByRole('textbox', { name: '声明内容' }), { target: { value: '第一天声明' } });
  fireEvent.click(screen.getByRole('button', { name: '发表声明' }));
  expect(screen.getByRole('button', { name: '重试同一声明' })).toBeTruthy();
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, round: 2, declarationUsedToday: false }} />);
  expect(screen.queryByRole('button', { name: '重试同一声明' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '以猎手身份发动声明' }).disabled).toBe(false);
});
