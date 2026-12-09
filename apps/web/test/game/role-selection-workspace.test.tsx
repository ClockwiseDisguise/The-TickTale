// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { NightAction, RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(snapshot: RoomSnapshot, active = false) {
  const store = snapshotStore(snapshot);
  render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} active={active} />);
  if (snapshot.viewer === 'storyteller') fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  return store;
}

function firstNightPlan(): NightAction {
  const base = targetAction('Investigator');
  return { ...base, stage: 'decision', eligiblePlayers: [], decision: { ...base.decision!, kind: 'storyteller', ownerSeat: undefined,
    type: 'informationPlan', informationPlan: { type: 'informationPlan', plan: { id: 'first-info', revision: 1, actionId: base.id,
      defaultVariantByOption: {}, options: [
        { id: 'poisoner-23', message: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 3 }], role: 'poisoner' }, registrationVariantIds: [] },
        { id: 'poisoner-34', message: { type: 'twoPlayersOneRole', players: [{ seat: 3 }, { seat: 4 }], role: 'poisoner' }, registrationVariantIds: [] },
        { id: 'spy-56', message: { type: 'twoPlayersOneRole', players: [{ seat: 5 }, { seat: 6 }], role: 'spy' }, registrationVariantIds: [] },
      ] }, registrationVariants: [] } } };
}

it('restores both information-plan Dreamer roles when cancelling an edit and preserves them across refresh', () => {
  const base = targetAction('Dreamer');
  const action: NightAction = { ...base, stage: 'decision', eligiblePlayers: [], decision: { ...base.decision!, kind: 'storyteller', ownerSeat: undefined,
    type: 'informationPlan', informationPlan: { type: 'informationPlan', plan: { id: 'dream-plan', revision: 1, actionId: base.id, defaultVariantByOption: {}, options: [
      { id: 'empath-imp', message: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'empath', evilRole: 'imp' }, registrationVariantIds: [] },
      { id: 'librarian-poisoner', message: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'librarian', evilRole: 'poisoner' }, registrationVariantIds: [] },
    ] }, registrationVariants: [] } } };
  const snapshot = hostSnapshot({ queue: [action] });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  act(() => store.replace({ ...snapshot }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认发送' }).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: action.id, answer: { planId: 'dream-plan', revision: 1, optionId: 'empath-imp' } }]);
});

it('keeps information-plan pair constraints through snapshot refreshes while selecting players', () => {
  const action = firstNightPlan();
  const snapshot = hostSnapshot({ queue: [action] });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  act(() => store.replace({ ...snapshot }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^3号，/ }).disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^4号，/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^3号，/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择告知角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^投毒者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: action.id, answer: { planId: 'first-info', revision: 1, optionId: 'poisoner-23' } }]);
});

it('constrains players to the chosen information role without clearing that role on partial picks', () => {
  const action = firstNightPlan();
  const snapshot = hostSnapshot({ queue: [action] });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择告知角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^投毒者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^5号，/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  act(() => store.replace({ ...snapshot }));
  fireEvent.click(screen.getByRole('button', { name: /^3号，/ }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认发送' }).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: action.id, answer: { planId: 'first-info', revision: 1, optionId: 'poisoner-23' } }]);
});

function dreamerInformation(): NightAction {
  const action = targetAction('Dreamer');
  return { ...action, stage: 'decision', eligiblePlayers: [], targetCount: 0, decision: {
    ...action.decision!, roleId: 'dreamer', kind: 'storyteller', ownerSeat: undefined, type: 'dreamerInformation', candidates: [], min: 1, max: 1,
    dreamerInformation: { type: 'dreamerInformation', targetSeat: 2, goodRoles: ['empath', 'librarian'],
      evilRoles: ['imp', 'poisoner'], pairs: [
        { goodRole: 'empath', evilRole: 'imp' }, { goodRole: 'empath', evilRole: 'poisoner' },
        { goodRole: 'librarian', evilRole: 'poisoner' },
      ] },
  } };
}

it('lets the Dreamer choose a server-authorized dead player after a snapshot refresh and submit from the workspace', () => {
  const action = { ...targetAction('Dreamer'), targetCount: 1, eligiblePlayers: ['s2', 's3'], decision: {
    ...targetAction().decision!, roleId: 'dreamer', min: 1, max: 1, candidates: [2, 3],
  } };
  const snapshot = playerSnapshot({ myRole: { roleId: 'Dreamer', faction: 'good' }, myAction: action });
  snapshot.seats[1]!.alive = false;
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  act(() => store.replace({ ...snapshot }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^1号，/ }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(store.commands).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(store.commands).toEqual([{ type: 'submitAction', actionId: action.id, ids: ['s2'], roleIds: [] }]);
});

it('keeps both Dreamer role pickers usable through live workspace snapshots and sends the chosen pair', () => {
  const action = dreamerInformation();
  const snapshot = hostSnapshot({ queue: [action] });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  act(() => store.replace({ ...snapshot }));
  const good = screen.getByRole<HTMLButtonElement>('button', { name: /^共情者：/ });
  expect(good.disabled).toBe(false);
  fireEvent.click(good);
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  act(() => store.replace({ ...snapshot }));
  const evil = screen.getByRole<HTMLButtonElement>('button', { name: /^小恶魔：/ });
  expect(evil.disabled).toBe(false);
  fireEvent.click(evil);
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: action.id,
    answer: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'empath', evilRole: 'imp' } }]);
});

it('restores the whole Dreamer pair when cancelling an edit that invalidated its other role', () => {
  const store = open(hostSnapshot({ queue: [dreamerInformation()] }));
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: 'target-1',
    answer: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'empath', evilRole: 'imp' } }]);
});

it('only offers Dreamer good roles that have a legal evil-role partner', () => {
  const action = dreamerInformation();
  action.decision!.dreamerInformation!.pairs = [
    { goodRole: 'librarian', evilRole: 'imp' }, { goodRole: 'librarian', evilRole: 'poisoner' },
  ];
  open(hostSnapshot({ queue: [action] }));
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^共情者：/ }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^图书管理员：/ }).disabled).toBe(false);
});

it('lets the Seamstress pass, but prevents submitting a half-filled pair', () => {
  const action = { ...targetAction('Seamstress'), eligiblePlayers: ['s2', 's3'], decision: {
    ...targetAction().decision!, roleId: 'seamstress', min: 0, max: 2, candidates: [2, 3], allowedCounts: [0, 2],
  } };
  const snapshot = playerSnapshot({ myRole: { roleId: 'Seamstress', faction: 'good' }, myAction: action });
  const store = open(snapshot);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '本次不使用' });
  expect(submit.disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^3号，/ }));
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(store.commands).toEqual([{ type: 'submitAction', actionId: action.id, ids: ['s2', 's3'] }]);
});

it('accepts one target when the host specifies the full zero-to-two range', () => {
  const action = { ...targetAction('Seamstress'), eligiblePlayers: ['s2', 's3'], decision: {
    ...targetAction().decision!, min: 0, max: 2, candidates: [2, 3],
  } };
  const store = open(playerSnapshot({ myRole: { roleId: 'Seamstress', faction: 'good' }, myAction: action }));
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: /^2号，/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(store.commands).toEqual([{ type: 'submitAction', actionId: action.id, ids: ['s2'] }]);
});

it('updates Klutz living targets while its public-claim picker remains open', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'complete', myRole: { roleId: 'Klutz', faction: 'good' },
    dayAbilities: [{ role: 'klutz', epoch: 'dead-klutz', remaining: 1, publiclyDead: true }] });
  snapshot.seats[0]!.alive = false;
  snapshot.seats[2]!.alive = false;
  snapshot.script = { ...snapshot.script!, roles: [...snapshot.script!.roles, 'Klutz'] };
  snapshot.roles = [...snapshot.roles, { id: 'klutz', icon: 'Klutz', name: '呆瓜', team: 'outsider', enabled: true }];
  const store = open(snapshot, true);
  fireEvent.click(screen.getByRole('button', { name: '发表公开声明' }));
  const dialog = screen.getByRole('dialog', { name: '发表公开声明' });
  fireEvent.click(within(dialog).getByRole('tab', { name: /呆瓜/ }));
  act(() => store.replace({ ...snapshot, seats: snapshot.seats.map(seat => ({ ...seat,
    alive: seat.id === 's2' ? false : seat.id === 's3' ? true : seat.alive })) }));
  expect(within(dialog).getByRole<HTMLButtonElement>('radio', { name: /2号/ }).disabled).toBe(true);
  expect(within(dialog).getByRole<HTMLButtonElement>('radio', { name: /3号/ }).disabled).toBe(false);
  fireEvent.click(within(dialog).getByRole('radio', { name: /3号/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: '确认呆瓜选择' }));
  expect(store.commands).toEqual([{ type: 'klutzClaim', id: 's3', intentId: expect.any(String) }]);
});

it.each(['Philosopher', 'Courtier'])('lets %s retain its ability instead of auto-picking the only role', roleId => {
  const action = { ...targetAction(roleId), eligiblePlayers: [], eligibleRoles: ['Librarian'], targetCount: 0, roleCount: 1,
    decision: { ...targetAction().decision!, roleId: roleId.toLowerCase(), type: 'chooseRole' as const, min: 0, max: 1, allowNone: true,
      candidates: [], roles: ['librarian'] } };
  const snapshot = playerSnapshot({ myRole: { roleId, faction: 'good' }, myAction: action });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择 1 个角色' }));
  act(() => store.replace({ ...snapshot }));
  expect(screen.getByRole('button', { name: '选择 1 个角色' }).querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '本次不使用' }));
  expect(store.commands).toEqual([{ type: 'submitAction', actionId: action.id, roleIds: [] }]);
});

it('revalidates an open Dreamer picker and requires explicit replacements for revoked drafts', () => {
  const action = dreamerInformation();
  const snapshot = hostSnapshot({ queue: [action] });
  const store = open(snapshot);
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^小恶魔：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择善良角色' }));
  const updated = { ...action, decision: { ...action.decision!, dreamerInformation: {
    ...action.decision!.dreamerInformation!, pairs: [{ goodRole: 'librarian', evilRole: 'poisoner' }],
  } } };
  act(() => store.replace({ ...snapshot, queue: [updated] }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^共情者：/ }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^图书管理员：/ }).disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认发送' }).disabled).toBe(true);
  expect(store.commands).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  fireEvent.click(screen.getByRole('button', { name: '选择邪恶角色' }));
  fireEvent.click(screen.getByRole('button', { name: /^投毒者：/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(store.commands).toEqual([{ type: 'answer', actionId: action.id,
    answer: { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'librarian', evilRole: 'poisoner' } }]);
});
