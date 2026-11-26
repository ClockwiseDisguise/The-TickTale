// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, room } from '../fixtures/snapshots';

afterEach(cleanup);

it('clears a saved setup role in the live draft and restores it on cancellation', () => {
  const choice = { seat: 1, id: 'setup', prompt: '开局角色', candidates: ['Librarian', 'Imp'], value: 'Librarian' };
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  render(<SettingsPanel snapshot={hostSnapshot({ phase: 'setup', setupChoices: [choice] })} room={room} send={send}
    begin={value => { request = value; }} now={0} confirm={() => {}} distribute={() => {}} />);
  const trigger = screen.getByRole('button', { name: '1号 玩家1 · 开局角色' });
  fireEvent.click(trigger);
  act(() => request.complete([]));
  expect(trigger.querySelector('.game-seat--empty')).toBeTruthy();
  expect(trigger.textContent).not.toContain('图书管理员');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /保存设置选项/ }).disabled).toBe(true);
  act(() => request.cancel!());
  expect(trigger.textContent).toContain('图书管理员');
  expect(send).not.toHaveBeenCalled();
});

it('holds each custom setup role as a draft until saved and drops revoked choices', () => {
  const choice = { seat: 1, id: 'setup', prompt: '开局角色', candidates: ['Librarian', 'Imp'], value: 'Librarian' };
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [choice] });
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  const props = { room, send, begin: (value: typeof request) => { request = value; }, confirm: vi.fn(), distribute: vi.fn(), now: 0 };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  const trigger = screen.getByRole('button', { name: '1号 玩家1 · 开局角色' });
  fireEvent.click(trigger);
  act(() => request.complete(['Imp']));
  expect(send).not.toHaveBeenCalled();
  expect(trigger.textContent).toContain('小恶魔');
  const save = screen.getByRole('button', { name: /保存设置选项/ }) as HTMLButtonElement;
  fireEvent.click(save);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'roleChoice', id: '1', key: 'setup', text: 'Imp' });
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, setupChoices: [{ ...choice, candidates: ['Librarian'] }] }} />);
  expect(save.disabled).toBe(true);
  expect(trigger.textContent).toContain('图书管理员');
});

it('requires an explicitly selected script even if an outdated checklist is complete', () => {
  const snapshot = hostSnapshot({ phase: 'setup', script: null, scriptId: '' });
  const send = vi.fn(() => true); const distribute = vi.fn();
  render(<SettingsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={() => {}} distribute={distribute} />);
  const deal = screen.getByRole('button', { name: /核对并分发角色/ }) as HTMLButtonElement;
  expect(deal.disabled).toBe(true);
  expect((screen.getByRole('button', { name: '随机预设角色' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(deal);
  expect(distribute).not.toHaveBeenCalled();
});

it('shows local composition and actionable setup errors alongside editable, validated time settings', () => {
  const snapshot = hostSnapshot({ phase: 'setup',
    distribution: { current: { townsfolk: 4, outsider: 0, minion: 0, demon: 1 }, target: { townsfolk: 3, outsider: 0, minion: 1, demon: 1 } },
    setupIssues: [{ code: 'team-count-mismatch', message: 'minion count mismatch', team: 'minion', expected: 1, actual: 0 }],
    checklist: [{ text: '角色配置有效', done: false }],
  });
  const send = vi.fn(() => true);
  const view = render(<SettingsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(screen.getByLabelText('角色配比').textContent).toContain('镇民4 / 3');
  expect(screen.getByText('爪牙需要 1 名，当前 0 名')).toBeTruthy();
  const summary = screen.getByText('时间与播报延迟').closest('summary')!;
  fireEvent.click(summary);
  const input = screen.getByRole('spinbutton', { name: '白天公聊' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '10' } }); fireEvent.blur(input);
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText(/请输入 60–600/)).toBeTruthy();
  fireEvent.click(summary);
  expect(summary.getAttribute('aria-expanded')).toBe('true');
  fireEvent.change(input, { target: { value: '120' } }); fireEvent.blur(input);
  expect(send).toHaveBeenCalledWith({ type: 'time', key: 'chat', value: 120 });
  view.rerender(<SettingsPanel snapshot={{ ...snapshot, times: { ...snapshot.times, chat: 180 } }} room={room} send={send} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(input.value).toBe('180');
});

it('disables unavailable random presets locally and applies feasible ones without a popup', () => {
  const send = vi.fn(() => true); const confirm = vi.fn();
  const snapshot = hostSnapshot({ phase: 'setup', canRandomize: false });
  const props = { room, send, begin: () => {}, now: 0, confirm, distribute: () => {} };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  const button = screen.getByRole('button', { name: '随机预设角色' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true); fireEvent.click(button);
  expect(send).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, canRandomize: true, secretSeats: snapshot.secretSeats.map(seat => ({ ...seat, presetRole: 'Soldier' })) }} />);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledWith({ type: 'randomize' });
  expect(confirm).not.toHaveBeenCalled();
});

it('offers first night after dealing and locks role configuration', () => {
  const snapshot = hostSnapshot({ phase: 'setup', rolesDealt: true });
  const send = vi.fn(() => true);
  const props = { snapshot, room, send, begin: () => {}, now: 0, confirm: vi.fn() };
  render(<SettingsPanel {...props} distribute={() => {}} />);
  expect((screen.getByLabelText('座位人数') as HTMLInputElement).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: /核对并分发角色/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /进入首夜/ }));
  expect(send).toHaveBeenCalledWith({ type: 'night' });
  cleanup();
  render(<DecisionsPanel {...props} />);
  expect(screen.getByRole('button', { name: /进入首夜/ })).toBeTruthy();
});

it('keeps the drunk disguise on the seat instead of duplicating its selector in settings', () => {
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [{ seat: 1, id: 'disguise', prompt: '酒鬼伪装', candidates: ['Librarian'] }] });
  snapshot.secretSeats[0]!.presetRole = 'Drunk';
  render(<SettingsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(screen.queryByRole('combobox', { name: /酒鬼/ })).toBeNull();
});

it('keeps a generic deal-time decision actionable without offering first night early', () => {
  const snapshot = hostSnapshot({ phase: 'setup', rolesDealt: true, lifecycle: 'starting', queue: [pairAction()] });
  const props = { snapshot, room, send: () => true, begin: () => {}, now: 0, confirm: () => {} };
  render(<DecisionsPanel {...props} />);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /进入首夜/ })).toBeNull();
  cleanup();
  render(<SettingsPanel {...props} distribute={() => {}} />);
  expect(screen.queryByRole('button', { name: /进入首夜/ })).toBeNull();
});

it('shows night progress and the current actionable choice before the full queue', () => {
  const active = pairAction();
  const snapshot = hostSnapshot({ queue: [{ ...active, id: 'already-done', status: 'done' }, active] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  const progress = screen.getByRole<HTMLProgressElement>('progressbar', { name: '夜晚行动进度' });
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  const queue = screen.getByRole('heading', { name: '夜晚行动队列' });
  expect([progress.value, progress.max]).toEqual([1, 2]);
  expect(progress.compareDocumentPosition(choice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(choice.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it.each(['waiting', 'active', 'delegated'] as const)('waits for a %s action without exposing dawn settlement', status => {
  const snapshot = hostSnapshot({ queue: [{ ...pairAction(), status, decision: undefined, stage: 'complete', canAnswer: false }] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.queryByRole('button', { name: '确认结算，进入白天' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '黎明结算' })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('等待');
});

it('waits for the authoritative engine handoff even when all recorded actions are complete', () => {
  const snapshot = hostSnapshot({ resolving: true, queue: [{ ...pairAction(), status: 'done', decision: undefined }] });
  const view = render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.queryByRole('button', { name: '确认结算，进入白天' })).toBeNull();
  view.rerender(<DecisionsPanel snapshot={{ ...snapshot, resolving: false }} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.getByRole('button', { name: '确认结算，进入白天' })).toBeTruthy();
});

it('allows dawn when the authoritative engine is idle after an unscheduled death-triggered decision', () => {
  const snapshot = hostSnapshot({ resolving: false, queue: [{ ...pairAction(), id: 'decision-action:sweetheart-death', roleId: 'Sweetheart', status: 'active', stage: 'complete', decision: undefined }] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.getByRole('button', { name: '确认结算，进入白天' })).toBeTruthy();
});

it('lets a drunk librarian send the permitted no-outsiders answer through the existing card', () => {
  const action = pairAction(); action.roleId = 'Librarian'; action.canAdjust = true;
  action.informationChoice!.allowNone = true;
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  expect(screen.getByText(/醉酒或中毒/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '没有外来者在场' }));
  expect(send).toHaveBeenCalledWith({ type: 'selectInformation', actionId: action.id, key: 'none', yes: true });
});
