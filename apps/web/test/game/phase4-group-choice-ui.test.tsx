// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import type { NightAction } from '../../src/features/game/model';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('renders Cult Leader parallel option choice with live public drafts and submits chosen option', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'day', round: 1 });
  const action: NightAction = {
    id: 'cult-1', actorId: snapshot.seats[0]!.id, roleId: 'Cultleader', mode: 'M3', stage: 'choose', status: 'active',
    canAnswer: true, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    decision: {
      id: 'd-cult', kind: 'choose', type: 'chooseOption', prompt: '1号邀请所有玩家加入邪教',
      ownerSeat: 1, canAnswer: true, candidates: [], min: 0, max: 0, roles: [], pairs: [], allowNone: false,
      options: [{ id: 'join', label: '加入' }, { id: 'decline', label: '不加入' }],
      group: {
        id: 'g-cult', mode: 'parallel', visibility: 'public', startedAt: 1000,
        drafts: [{ seat: 2, value: 'join' }],
      },
    },
  };

  render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={send} host={false} now={1000} />);
  expect(within(screen.getByLabelText('当前群体选择状态')).getByText('加入')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '加入' }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'cult-1', answer: 'join' });
});

it('renders Al-Hadikhia sequential live-or-die choice and submits answer', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'night', round: 2 });
  const action: NightAction = {
    id: 'ah-1', actorId: snapshot.seats[0]!.id, roleId: 'Alhadikhia', mode: 'M3', stage: 'choose', status: 'active',
    canAnswer: true, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    decision: {
      id: 'd-ah', kind: 'choose', type: 'chooseOption', prompt: '选择生或死',
      ownerSeat: 1, canAnswer: true, candidates: [], min: 0, max: 0, roles: [], pairs: [], allowNone: false,
      options: [{ id: 'live', label: '选择生' }, { id: 'die', label: '选择死' }],
      group: { id: 'g-ah', mode: 'sequential', visibility: 'sealed', startedAt: 1000 },
    },
  };

  render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={send} host={false} now={1000} />);
  fireEvent.click(screen.getByRole('button', { name: '选择生' }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: 'ah-1', answer: 'live' });
});

it('renders Boomdandy mutable countdown pointer choice and storyteller freeze button', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'day', round: 2 });
  const s2 = snapshot.seats[1]!.id;
  const s3 = snapshot.seats[2]!.id;
  const begin: BeginSelection = (request) => request.complete([s3]);
  const action: NightAction = {
    id: 'boom-1', actorId: snapshot.seats[0]!.id, roleId: 'Boomdandy', mode: 'M3', stage: 'choose', status: 'active',
    canAnswer: true, targets: [], roleTargets: [], targetCount: 1, roleCount: 0,
    eligiblePlayers: [s2, s3], eligibleRoles: [],
    decision: {
      id: 'd-boom', kind: 'choose', type: 'choosePlayer', prompt: '倒数结束时，指向一名存活玩家',
      ownerSeat: 1, canAnswer: true, candidates: [2, 3], min: 1, max: 1, roles: [], pairs: [], allowNone: false,
      group: {
        id: 'g-boom', mode: 'parallel', visibility: 'public', startedAt: 1000, deadlineAt: 11000,
        mutableUntilDeadline: true, ownDraft: 2, drafts: [{ seat: 1, value: 2 }, { seat: 2, value: 3 }],
      },
    },
  };

  render(<ActionCard action={action} snapshot={snapshot} begin={begin} send={send} host={false} now={2000} />);
  expect(screen.getByText('截止前可随时修改你的选择。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /选择一名玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: '更新选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: 'boom-1', ids: [s3] });

  cleanup();
  const stSnap = hostSnapshot({ phase: 'day', round: 2 });
  render(<ActionCard action={{ ...action, canAnswer: false, decision: { ...action.decision!, canAnswer: false } }} snapshot={stSnap} begin={() => {}} send={send} host now={2000} />);
  fireEvent.click(screen.getByRole('button', { name: '立即截止并结算' }));
  expect(send).toHaveBeenCalledWith({ type: 'groupChoiceClock', id: 'g-boom', yes: true });
});

it('renders Lil Monsta shared minion drafts for caretaker consensus', () => {
  const snapshot = playerSnapshot({ phase: 'night', round: 1 });
  const s2 = snapshot.seats[1]!.id;
  const s3 = snapshot.seats[2]!.id;
  const action: NightAction = {
    id: 'lm-1', actorId: s2, roleId: 'Lilmonsta', mode: 'M3', stage: 'choose', status: 'active',
    canAnswer: true, targets: [], roleTargets: [], targetCount: 1, roleCount: 0,
    eligiblePlayers: [s2, s3], eligibleRoles: [],
    decision: {
      id: 'd-lm', kind: 'choose', type: 'choosePlayer', prompt: '小怪宝：共同选择本夜的照看者',
      ownerSeat: 2, canAnswer: true, candidates: [2, 3], min: 1, max: 1, roles: [], pairs: [], allowNone: false,
      group: {
        id: 'g-lm', mode: 'parallel', visibility: 'sealed', startedAt: 1000,
        shareDrafts: true, drafts: [{ seat: 5, value: 2 }],
      },
    },
  };

  render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={() => true} host={false} now={1000} />);
  expect(screen.getByText('队友意向实时可见，意见一致后自动提交。')).toBeTruthy();
  expect(within(screen.getByLabelText('当前群体选择状态')).getByText(/2号/)).toBeTruthy();
});
