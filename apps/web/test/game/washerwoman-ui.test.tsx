// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { GameRoom } from '../../src/features/game/GameRoom';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import { hostSnapshot, playerSnapshot, pairAction, snapshotStore } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = { id: 'washerwoman-ui', title: '洗衣妇流程', viewer: 'player', mode: 'joined', profile: { id: 'player', username: 'player', displayName: '旅人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('selects both players from one authorized pair and sends the information after a role is chosen', () => {
  const snapshot = playerSnapshot();
  const action: NightAction = { ...pairAction(), roleId: 'Washerwoman', mode: 'M1', stage: 'decision', informationChoice: { players: [null, null], roleId: null, eligiblePlayers: [['s2'], ['s4']], eligiblePairs: [['s2', 's4'], ['s3', 's5']], eligibleRoles: ['Monk'], ready: false } };
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  const { rerender } = render(<ActionCard action={action} snapshot={snapshot} host begin={value => { request = value; }} send={send} now={Date.now()} />);
  expect((screen.getByRole('button', { name: '发送信息' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 2, eligible: ['s2', 's4', 's3', 's5'], allowedGroups: [['s2', 's4'], ['s3', 's5']] });
  request!.complete(['s2', 's5']);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'selectInformation', actionId: action.id, key: 'role', id: 'Monk' });
  request!.complete(['s4', 's2']);
  expect(send).toHaveBeenLastCalledWith({ type: 'selectInformation', actionId: action.id, key: 'players', ids: ['s4', 's2'] });
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request).toMatchObject({ kind: 'roles', count: 1, eligible: ['Monk'] });
  const ready = { ...action, informationChoice: { ...action.informationChoice!, players: ['s2', 's4'] as [string, string], roleId: 'Monk', ready: true } };
  rerender(<ActionCard action={ready} snapshot={snapshot} host begin={() => {}} send={send} now={Date.now()} />);
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'resolve', actionId: action.id }, '信息已发送');
});

it('keeps a compatible first player and offers newly authorized partners while the picker is open', () => {
  const action = pairAction();
  const store = snapshotStore(hostSnapshot({ queue: [action] }));
  const dispatch = store.adapter.dispatch;
  vi.spyOn(store.adapter, 'dispatch').mockImplementation(command => {
    dispatch(command);
    if (command.type !== 'selectInformation') return;
    const snapshot = store.adapter.getSnapshot();
    if (!('queue' in snapshot)) return;
    const current = snapshot.queue[0]!;
    const choice = current.informationChoice!;
    store.replace({ ...snapshot, queue: [{ ...current, informationChoice: { ...choice,
      ...(command.key === 'players' ? { players: [command.ids?.[0] ?? null, command.ids?.[1] ?? null] as [string | null, string | null] }
        : command.key === 'role' ? { roleId: command.id ?? null } : {}),
    } }] });
  });
  vi.spyOn(network, 'createRemoteAdapter').mockReturnValue(store.adapter);
  render(<GameRoom room={{ ...room, viewer: 'storyteller' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  const seat = (number: number) => screen.getByRole('button', { name: new RegExp('^' + number + '号，') }) as HTMLButtonElement;
  fireEvent.click(seat(2));
  fireEvent.click(seat(4));
  expect(store.commands).toContainEqual({ type: 'selectInformation', actionId: action.id, key: 'players', ids: ['s2', 's4'] });

  const snapshot = store.adapter.getSnapshot();
  const current = 'queue' in snapshot ? snapshot.queue[0]! : action;
  const updated: NightAction = { ...current, informationChoice: { ...current.informationChoice!, eligiblePairs: [['s2', 's3'], ['s4', 's5']] } };
  act(() => store.replace(hostSnapshot({ queue: [updated] })));
  expect(seat(2).getAttribute('aria-pressed')).toBe('true');
  expect(seat(4).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: '确定' })).toBeNull();
  expect(seat(3).disabled).toBe(false);
  fireEvent.click(seat(3));
  expect(store.commands).toContainEqual({ type: 'selectInformation', actionId: action.id, key: 'players', ids: ['s2', 's3'] });
  expect(store.commands.filter(command => command.type !== 'selectInformation' && command.type !== 'tick')).toEqual([]);
});

it('notifies from another tab, navigates to My Role, and retains the receipt after acknowledgement and remount', async () => {
  const store=snapshotStore(playerSnapshot());
  vi.spyOn(network,'createRemoteAdapter').mockReturnValue(store.adapter);
  const props = { room, onLeave: () => {}, onProfile: () => {} };
  const view = render(<GameRoom {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  act(() => store.replace(playerSnapshot({nightInformation:[{id:'receipt',channel:'ability',messageType:'twoPlayersOneRole',sourceRoleId:'Washerwoman',round:1,playerIds:['s2','s4'],roleId:'Librarian',text:'2号与4号中有一人是图书管理员。'}]})));
  expect(screen.getByRole('dialog', { name: '您已获得信息' })).toBeTruthy();
  expect(screen.getByRole('dialog').textContent).toContain('说书人已向您发送夜晚信息');
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '去查看' }));
  expect(screen.getByRole('tab', { name: '我的角色' }).getAttribute('aria-selected')).toBe('true');
  const information = screen.getByRole('region', { name: '收到的信息' });
  expect(information.textContent).toContain('中有一人是');
  await waitFor(() => expect(document.activeElement).toBe(information));

  expect(screen.getByRole('region', { name: '收到的信息' }).textContent).toContain('中有一人是');
  view.unmount(); render(<GameRoom {...props} />);
  expect(screen.queryByRole('dialog', { name: '您已获得信息' })).toBeNull();
  expect(screen.getByRole('region', { name: '收到的信息' }).textContent).toContain('中有一人是');
});

it.each([
  { roleId: 'Washerwoman', roleName: '洗衣妇' },
  { roleId: 'Librarian', roleName: '图书管理员' },
])('announces the dealt $roleId identity and guides the player to My Role', async ({ roleId, roleName }) => {
  const store = snapshotStore(playerSnapshot({ phase: 'setup', rolesDealt: false, myRole: undefined }));
  vi.spyOn(network, 'createRemoteAdapter').mockReturnValue(store.adapter);
  const props = { room, onLeave: () => {}, onProfile: () => {} };
  const view = render(<GameRoom {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  act(() => store.replace(playerSnapshot({ phase: 'setup', rolesDealt: true, myRole: { roleId, faction: 'good' }, nightInformation: [{
    id: 'identity-receipt', channel: 'setup', messageType: 'identity', sourceRoleId: '', roleId,
    round: 1, playerIds: [], text: `你的角色是${roleName}，阵营为善良。`,
  }] })));

  const notice = screen.getByRole('dialog', { name: '你的身份是' });
  expect(notice.querySelector('.modal__body')?.textContent).toBe(roleName);
  expect(notice.querySelector('img')?.getAttribute('src')).toBe(`/char-avatar/${roleId}.webp`);
  expect(within(notice).getByRole('button', { name: '关闭弹窗' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(within(notice).getByRole('button', { name: '去查看' }));
  expect(screen.getByRole('tab', { name: '我的角色' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('region', { name: '收到的信息' })).toBeNull();
  expect(screen.getByRole('heading', { name: roleName })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('region', { name: '角色与对局操作' })));

  view.unmount(); render(<GameRoom {...props} />);
  expect(screen.queryByRole('dialog', { name: '你的身份是' })).toBeNull();
});
