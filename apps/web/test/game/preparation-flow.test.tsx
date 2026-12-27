// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, pairAction, room } from '../fixtures/snapshots';

afterEach(cleanup);

it('keeps the Alchemist corner choice out of the settings panel', () => {
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [{ seat: 1, id: 'ability', prompt: '炼金术士能力', candidates: ['Poisoner'] }] });
  snapshot.secretSeats[0] = { id: 's1', presetRole: 'Alchemist', trueFaction: 'good', drunk: false, poisoned: false };
  render(<SettingsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(screen.queryByRole('button', { name: /炼金术士能力/ })).toBeNull();
});

it('applies a setup role choice immediately and keeps the saved value on cancellation', () => {
  const choice = { seat: 1, id: 'setup', prompt: '开局角色', candidates: ['Librarian', 'Imp'], value: 'Librarian' };
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  render(<SettingsPanel snapshot={hostSnapshot({ phase: 'setup', setupChoices: [choice] })} room={room} send={send}
    begin={value => { request = value; }} now={0} confirm={() => {}} distribute={() => {}} />);
  const trigger = screen.getByRole('button', { name: '1号 玩家1 · 开局角色' });
  fireEvent.click(trigger);
  act(() => request.complete(['Imp']));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'roleChoice', id: '1', key: 'setup', text: 'Imp' });
  act(() => request.cancel!());
  expect(send).toHaveBeenCalledTimes(1);
  expect(trigger.textContent).toContain('图书管理员');
  expect(screen.queryByRole('button', { name: /保存设置选项/ })).toBeNull();
});

it('sends each new setup role immediately and hides a revoked saved value', () => {
  const choice = { seat: 1, id: 'setup', prompt: '开局角色', candidates: ['Librarian', 'Imp'], value: 'Librarian' };
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [choice] });
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  const props = { room, send, begin: (value: typeof request) => { request = value; }, confirm: vi.fn(), distribute: vi.fn(), now: 0 };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  const trigger = screen.getByRole('button', { name: '1号 玩家1 · 开局角色' });
  fireEvent.click(trigger);
  act(() => request.complete(['Imp']));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'roleChoice', id: '1', key: 'setup', text: 'Imp' });
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, setupChoices: [{ ...choice, value: 'Imp', candidates: ['Librarian', 'Washerwoman'] }] }} />);
  expect(trigger.textContent).not.toContain('小恶魔');
  expect(trigger.querySelector('.game-seat--empty')).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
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

it('先解释剧本人数限制，人数符合要求后再按新座位提示缺少的角色', () => {
  const host = hostSnapshot({ phase: 'setup' });
  const script = { ...host.script!, id: 'trust', name: '信任', minPlayers: 7 };
  const snapshot = { ...host, script, scriptId: script.id, seats: host.seats.slice(0, 6),
    secretSeats: host.secretSeats.slice(0, 6).map(seat => ({ ...seat, presetRole: seat.trueRole })),
    checklist: [{ text: '准备完成，可以分发', done: false }],
    setupIssues: [{ code: 'player-count-out-of-range', message: 'outside range' },
      { code: 'team-count-mismatch', message: 'mismatch', team: 'outsider', actual: 1, expected: 3 }],
  };
  const props = { room, send: () => true, begin: () => {}, now: 0, confirm: vi.fn(), distribute: vi.fn() };
  const view = render(<SettingsPanel {...props} snapshot={snapshot} />);
  expect(screen.getByRole('status').textContent).toBe('《信任》需要 7–15 人，当前 6 人。请增加 1 个座位或更换剧本。');
  expect(screen.getByRole('button', { name: '核对并分发角色' })).toHaveProperty('disabled', true);
  view.rerender(<SettingsPanel {...props} snapshot={{ ...snapshot, seats: host.seats, setupIssues: [] }} />);
  expect(screen.getByRole('status').textContent).toContain('7 号尚未预设角色');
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
  const input = screen.getByRole('spinbutton', { name: '白天公聊' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '10' } }); fireEvent.blur(input);
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText(/请输入 60–600/)).toBeTruthy();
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

it.each([['Drunk', '酒鬼伪装'], ['Lunatic', '疯子伪装']])('keeps the %s disguise on the seat instead of duplicating its selector in settings', (presetRole, prompt) => {
  const snapshot = hostSnapshot({ phase: 'setup', setupChoices: [
    { seat: 1, id: 'disguise', prompt, candidates: ['Librarian', 'Imp'] },
    { seat: 2, id: 'setup', prompt: '开局角色', candidates: ['Librarian', 'Imp'] },
  ] });
  snapshot.secretSeats[0]!.presetRole = presetRole;
  render(<SettingsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(screen.queryByRole('button', { name: `1号 玩家1 · ${prompt}` })).toBeNull();
  expect(screen.getByRole('button', { name: '2号 玩家2 · 开局角色' })).toBeTruthy();
});

it('keeps a generic deal-time decision actionable without offering first night early', () => {
  const snapshot = hostSnapshot({ phase: 'setup', rolesDealt: true, lifecycle: 'starting', queue: [pairAction()] });
  const props = { snapshot, room, send: () => true, begin: () => {}, now: 0, confirm: () => {} };
  render(<DecisionsPanel {...props} />);
  expect(screen.queryByRole('tablist', { name: '说书人行动队列' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '开局行动' })).toBeNull();
  expect(screen.getByRole('button', { name: '选择 2 名玩家' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /进入首夜/ })).toBeNull();
  cleanup();
  render(<SettingsPanel {...props} distribute={() => {}} />);
  expect(screen.queryByRole('button', { name: /进入首夜/ })).toBeNull();
});

it('shows night progress in the full queue before the current actionable choice', () => {
  const active = pairAction();
  const snapshot = hostSnapshot({ queue: [{ ...active, id: 'already-done', status: 'done' }, active] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  const queue = screen.getByRole('heading', { name: '夜晚行动' });
  expect(document.querySelector('.action-deck__index')?.textContent).toMatch(/^\d+ \/ \d+$/);
  expect(queue.compareDocumentPosition(choice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it.each(['waiting', 'active', 'delegated'] as const)('waits for a %s action without exposing dawn settlement', status => {
  const snapshot = hostSnapshot({ queue: [{ ...pairAction(), status, decision: undefined, stage: 'complete', canAnswer: false }] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.queryByRole('button', { name: '进入白天' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '黎明结算' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(status === 'waiting' ? '洗衣妇尚未开始。' : '本项行动进行中。');
  expect(screen.queryByText('已结算')).toBeNull();
});

it('waits for the authoritative engine handoff even when all recorded actions are complete', () => {
  const snapshot = hostSnapshot({ resolving: true, queue: [{ ...pairAction(), status: 'done', decision: undefined }] });
  const view = render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.queryByRole('button', { name: '进入白天' })).toBeNull();
  view.rerender(<DecisionsPanel snapshot={{ ...snapshot, resolving: false }} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  expect(screen.getByRole('button', { name: '进入白天' })).toBeTruthy();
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
