// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

const review = { id: 'review-1', actor: 1, day: 1, claim: { type: 'statement' as const, text: '我认为三号是恶魔。' } };
const title = '我的声明';
beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
  mockDialogMethods();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function openRoom(initial: RoomSnapshot, simulation = false) {
  const store = snapshotStore(initial);
  const props = { room: { ...room, viewer: initial.viewer }, adapterFactory: () => store.adapter, onLeave() {}, onProfile() {}, simulation };
  const mount = () => render(<GameRoom {...props} />);
  const view = mount();
  return { ...store, view, mount, update: (next: RoomSnapshot) => act(() => store.replace(next)) };
}

it.each([true, false])('lets the storyteller allow or block the current private declaration inline in the daytime deck (allow=%s)', allow => {
  const game = openRoom(hostSnapshot({ phase: 'day', pendingDeclarationReview: review }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '提名投票' }));
  expect(screen.queryByRole('button', { name: '前往决策卡' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(document.body.textContent).toContain(review.claim.text);
  expect(document.body.textContent).toContain('玩家1');
  fireEvent.click(screen.getByRole('button', { name: allow ? '确认声明' : '驳回' }));
  expect(game.commands).toEqual([{ type: 'reviewDeclaration', id: 'review-1', actorId: '1', value: 1, yes: allow }]);
});

it('keeps the host abort control accessible inside a blocking declaration review', () => {
  const state = playerSnapshot({ phase: 'day', gameId: 'review-game', rolesDealt: true, isRoomHost: true, pendingDeclarationReview: review });
  state.roomMembers[0] = { ...state.roomMembers[0]!, host: true };
  const game = openRoom(state);
  const waiting = within(screen.getByRole('dialog', { name: title }));
  fireEvent.click(waiting.getByRole('button', { name: '中止并解散' }));
  fireEvent.click(screen.getByRole('button', { name: '确认中止并解散' }));
  expect(game.commands).toEqual([{ type: 'abortRoom', gameId: state.gameId }]);
});

it('keeps the author waiting, acknowledges a block across refresh, and preserves the used daily chance', () => {
  const base = playerSnapshot({ phase: 'day', gameId: 'review-game', pendingDeclarationReview: review, usedDeclarationsToday: ['slayer', 'statement'] });
  const state = { ...base, script: { ...base.script!, roles: [...base.script!.roles, 'Slayer'] } };
  const game = openRoom(state);
  const waiting = screen.getByRole('dialog', { name: title });
  expect(waiting.textContent).toContain('造谣者声明：');
  expect(waiting.textContent).toContain('请等说书人确认你的声明。');
  expect(within(waiting).queryByRole('button', { name: '确认声明' })).toBeNull();
  expect(within(waiting).queryByRole('button', { name: '继续' })).toBeNull();
  expect(within(waiting).queryByRole('button', { name: '中止并解散' })).toBeNull();
  const blocked = { ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: false } };
  game.update(blocked);
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('已驳回该声明');
  fireEvent.click(within(screen.getByRole('dialog', { name: title })).getByRole('button', { name: '继续' }));
  game.view.unmount(); game.mount();
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '发表公开声明' }));
  const claimDialog = screen.getByRole('dialog', { name: '发表公开声明' });
  expect(within(claimDialog).getByText('你今天已经发起过这项声明了。')).toBeTruthy();
  expect(within(claimDialog).getByRole<HTMLButtonElement>('button', { name: '公开射击' }).disabled).toBe(true);
});

it('lets the author acknowledge approved text while another player never sees private review details', () => {
  const state = playerSnapshot({ phase: 'day', pendingDeclarationReview: review });
  const game = openRoom(state);
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: true } });
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('请稍候，正在公布你的声明。');
  expect(within(screen.getByRole('dialog', { name: title })).queryByRole('button', { name: '继续' })).toBeNull();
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
  expect(screen.getByRole('dialog', { name: '公开声明' }).textContent).toContain('猎手');
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: true },
    declarationResult: { actor: 1, target: 3, ability: 'slayer', intentId: review.id, text: '没有发生任何事' } });
  fireEvent.click(within(screen.getByRole('dialog', { name: '公开声明' })).getByRole('button', { name: '继续' }));
  expect(screen.queryByRole('dialog', { name: title })).toBeNull();
});

it('prioritizes a new pending review over the storyteller previous outcome', () => {
  openRoom(hostSnapshot({ phase: 'day', pendingDeclarationReview: { ...review, id: 'next-review', actor: 2 },
    declarationReviewResult: { id: review.id, actor: 1, day: 1, allowed: false } }));
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(document.body.textContent).toContain('玩家2');
  expect(screen.getByRole('button', { name: '确认声明' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '继续' })).toBeNull();
});

it('keeps simulation tabs usable during review and still shows a rejection', () => {
  const state = playerSnapshot({ phase: 'day' });
  const game = openRoom(state, true);
  game.update({ ...state, pendingDeclarationReview: review });
  expect(screen.queryByRole('dialog')).toBeNull();
  const logs = screen.getByRole('tab', { name: '全局日志' });
  fireEvent.click(logs);
  expect(logs.getAttribute('aria-selected')).toBe('true');
  game.update({ ...state, declarationReviewResult: { id: review.id, actor: review.actor, day: review.day, allowed: false } });
  expect(screen.getByRole('dialog', { name: title }).textContent).toContain('已驳回该声明');
});

it('unlocks an unconfirmed storyteller review after reconnecting to the same authoritative pending review', () => {
  const state = hostSnapshot({ phase: 'day', pendingDeclarationReview: review });
  const game = openRoom(state);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const allow = () => screen.getByRole<HTMLButtonElement>('button', { name: '确认声明' });
  fireEvent.click(allow());
  expect(allow().disabled).toBe(true);
  game.update({ ...state, network: { ...state.network, connection: 'disconnected' } });
  expect(allow().disabled).toBe(true);
  game.update({ ...state, network: { ...state.network, connection: 'connected' } });
  expect(allow().disabled).toBe(false);
  fireEvent.click(allow());
  expect(game.commands).toHaveLength(2);
});

it('preserves a previously submitted text retry after the text editor is removed', () => {
  const snapshot = playerSnapshot({ phase: 'day', gameId: 'retry-review' });
  const send = vi.fn((_command: Command) => true);
  const props = { snapshot, room, send, begin() {}, now: 0 };
  sessionStorage.setItem(`declaration:retry-review:${snapshot.selfSeatId}`, JSON.stringify({ type: 'statement', text: '我的公开声明', intentId: 'legacy-text', day: snapshot.round }));
  const view = render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
  expect(send.mock.calls[0]?.[0]).toMatchObject({ type: 'publicClaim', text: '我的公开声明', intentId: expect.any(String) });
  expect(screen.queryByRole('button', { name: '公开声明角色' })).toBeNull();
  const command = send.mock.calls[0]![0];
  view.unmount(); render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
  expect(send.mock.calls.at(-1)?.[0]).toEqual(command);
});

it('drops a previous day retry and enables a fresh daily chance', () => {
  const snapshot = playerSnapshot({ phase: 'day', gameId: 'daily-review' });
  const props = { snapshot, room, send: vi.fn(() => true), begin() {}, now: 0 };
  sessionStorage.setItem(`declaration:daily-review:${snapshot.selfSeatId}`, JSON.stringify({ type: 'slayer', id: 's2', intentId: 'day-one', day: snapshot.round }));
  const view = render(<DeclarationPanel {...props} />);
  expect(screen.getByRole('button', { name: '重新提交' })).toBeTruthy();
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, round: 2, usedDeclarationsToday: [] }} />);
  expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '公开声明角色' }).disabled).toBe(false);
});

it.each([
  ['psychopath', '精神病患者'], ['cultleader', '异教领袖'], ['goblin', '哥布林'], ['klutz', '呆瓜'],
])('labels a %s declaration by role, including its private settlement', (tag, label) => {
  const pending = { ...review, claim: { type: 'custom' as const, tag, text: '2' } };
  const state = hostSnapshot({ phase: 'day', pendingDeclarationReview: pending });
  const game = openRoom(state);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const deck = within(screen.getByRole('region', { name: '说书人白天决策队列' }));
  expect(deck.getByRole('tab', { name: label })).toBeTruthy();
  expect(deck.getByRole('heading', { name: label })).toBeTruthy();
  game.update({ ...state, pendingDeclarationReview: undefined, declarationReviewDetails: {
    id: pending.id, actor: 1, day: 1, ability: tag, stage: 'settling', actualRole: 'imp', alive: true, drunk: false, poisoned: false,
  } });
  expect(deck.getByRole('tab', { name: label })).toBeTruthy();
});

it('routes the Damsel guess separately and never applies the guessing minion’s poison to the Damsel', () => {
  const claim = { type: 'roleGuess' as const, ability: 'damsel', guesses: [{ target: 2, role: 'damsel' }] };
  const state = hostSnapshot({ phase: 'day', pendingDeclarationReview: { ...review, claim }, declarationReviewDetails: {
    id: review.id, actor: 1, day: 1, stage: 'review', actualRole: 'poisoner', alive: true, drunk: false, poisoned: true,
  } });
  state.secretSeats[1]!.trueRole = 'Damsel';
  state.secretSeats[1]!.poisoned = false;
  const game = openRoom(state);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(screen.getByRole('tab', { name: '落难少女' })).toBeTruthy();
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  game.update({ ...state, secretSeats: state.secretSeats.map((seat, index) => index === 1 ? { ...seat, poisoned: true } : seat) });
  expect(screen.getByLabelText('特殊提示').textContent).toContain('落难少女已中毒');
});

it.each([true, false])('submits the Gossip ruling in one review command (truth=%s)', truth => {
  const game = openRoom(hostSnapshot({ phase: 'day', pendingDeclarationReview: review, declarationReviewDetails: {
    id: review.id, actor: 1, day: 1, stage: 'review', actualRole: 'gossip', eligible: true, alive: true, drunk: false, poisoned: true,
  } }));
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  fireEvent.click(screen.getByRole('button', { name: truth ? '声明为真' : '声明为假' }));
  expect(game.commands).toEqual([{ type: 'reviewDeclaration', id: review.id, actorId: '1', value: 1, yes: true, statementTruth: truth }]);
});
