// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { NoticeProvider } from '../../src/features/notices/Notices';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const section = () => within(screen.getByRole('region', { name: 'AI 发言节奏' }));
const radio = (name: string) => section().getByRole<HTMLInputElement>('radio', { name });
const input = (name: string) => section().getByLabelText<HTMLInputElement>(name);
const save = () => section().getByRole<HTMLButtonElement>('button', { name: '保存' });
const openAdvanced = () => fireEvent.click(section().getByText('高级设置'));

it('keeps start available during maintenance and removes the notice and its detail as soon as roles are dealt', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  mockResizeObserver();
  mockDialogMethods();
  const now = Date.now();
  const summary = '维护期间联机对局可能中断。';
  const notice = { kind: 'maintenance', id: 'soft-maintenance', revision: 1, reminderRevision: 1, updatedAt: now,
    title: '计划维护', body: '', summary, scopes: ['online'], startsAt: now - 1000, endsAt: now + 600000,
    outcome: 'planned', state: 'published', publishAt: now - 10000 };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async url =>
    Response.json(String(url).startsWith('/api/notices') ? { now, notices: [notice] } : {}));
  const host = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const setup = { ...host, roomMembers: host.roomMembers.map(member => ({ ...member, host: member.self })) };
  const store = snapshotStore(setup);
  const profile = { ...room.profile, id: host.roomMembers.find(member => member.self)!.id };
  render(<NoticeProvider><GameRoom room={{ ...room, profile, viewer: 'player' }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} /></NoticeProvider>);
  expect(await screen.findByText(summary)).toBeTruthy();
  expect(within(screen.getByRole('region', { name: '主持方式' })).getByRole('button', { name: '由我主持' })).toBeTruthy();
  expect(store.commands).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(store.commands).toEqual([{ type: 'distribute' }]);
  fireEvent.click(screen.getByText(summary));
  expect(screen.getByRole('dialog', { name: '公告与更新' })).toBeTruthy();
  for (const phase of ['setup', 'night', 'day'] as const) {
    act(() => store.replace({ ...setup, phase, rolesDealt: true, canStartGame: false }));
    expect(screen.queryByRole('dialog', { name: '公告与更新' })).toBeNull();
    expect(screen.queryByText('计划维护时段')).toBeNull();
  }
  act(() => store.replace({ ...setup, phase: 'day', dayStage: 'vote', rolesDealt: true, canStartGame: false }));
  expect(screen.queryByText('计划维护时段')).toBeNull();
});

it('blocks AI-led game start from the first unsaved edit until the server echoes the save', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const view = render(<PublicSetupPanel snapshot={snapshot} send={send} />);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: '开始对局' });
  expect(start.disabled).toBe(false);
  expect(section().getByRole('radiogroup', { name: 'AI 发言节奏' })).toBeTruthy();
  expect(radio('标准').checked).toBe(true);
  expect(radio('紧凑').checked).toBe(false);
  expect(radio('舒缓').checked).toBe(false);
  expect(section().getByText('高级设置').closest('details')?.open).toBe(false);
  fireEvent.click(radio('舒缓'));
  expect(radio('舒缓').checked).toBe(true);
  expect(start.disabled).toBe(true);
  fireEvent.click(save());
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'aiSpeech', aiSpeech: { preset: 'relaxed' } });
  expect(start.disabled).toBe(true);
  view.rerender(<PublicSetupPanel snapshot={{ ...snapshot, aiSpeech: { preset: 'relaxed' } }} send={send} />);
  expect(save().disabled).toBe(true);
  expect(start.disabled).toBe(false);
  fireEvent.click(start);
  expect(send).toHaveBeenLastCalledWith({ type: 'distribute' });
});

it.each([
  ['0.49', '4', /0\.5–30/], ['4', '30.01', /0\.5–30/], ['Infinity', '4', /0\.5–30/], ['', '4', /0\.5–30/],
  ['8', '4', /最小值不能大于最大值/],
])('rejects invalid public ranges (%s, %s) before submission', (minimum, maximum, message) => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  render(<PublicSetupPanel snapshot={snapshot} send={send} />);
  openAdvanced();
  fireEvent.change(input('公聊间隔最小值（秒）'), { target: { value: minimum } });
  fireEvent.change(input('公聊间隔最大值（秒）'), { target: { value: maximum } });
  fireEvent.click(save());
  const error = section().getByRole('alert');
  expect(error.textContent).toMatch(message);
  expect(input('公聊间隔最小值（秒）').getAttribute('aria-describedby')).toBe(error.id);
  expect(input('公聊间隔最小值（秒）').getAttribute('aria-invalid')).toBe('true');
  expect(input('冷场接话间隔最小值（秒）').getAttribute('aria-invalid')).not.toBe('true');
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始对局' }).disabled).toBe(true);
});

it.each([
  { presetChanged: false, minimum: 'e', maximum: '1.e' },
  { presetChanged: false, minimum: '1.e', maximum: '' },
  { presetChanged: true, minimum: 'e', maximum: '1.e' },
  { presetChanged: true, minimum: '', maximum: 'e' },
])('keeps incomplete input ($minimum, $maximum) dirty with preset changed=$presetChanged until cleared', ({ presetChanged, minimum, maximum }) => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  render(<PublicSetupPanel snapshot={snapshot} send={send} />);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: '开始对局' });
  if (presetChanged) fireEvent.click(radio('紧凑'));
  openAdvanced();
  const minimumInput = input('公聊间隔最小值（秒）');
  const maximumInput = input('公聊间隔最大值（秒）');
  fireEvent.input(minimumInput, { target: { value: minimum } });
  fireEvent.input(maximumInput, { target: { value: maximum } });
  expect(start.disabled).toBe(true);
  fireEvent.click(save());
  expect(send).not.toHaveBeenCalled();
  expect(section().getByRole('alert').textContent).toContain('0.5–30');
  expect([minimumInput.value, maximumInput.value]).toEqual([minimum, maximum]);

  fireEvent.input(minimumInput, { target: { value: '' } });
  fireEvent.input(maximumInput, { target: { value: '' } });
  expect(section().queryByRole('alert')).toBeNull();
  expect(start.disabled).toBe(presetChanged);
  if (presetChanged) {
    fireEvent.click(save());
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'aiSpeech', aiSpeech: { preset: 'brisk' } });
  } else {
    expect(save().disabled).toBe(true);
  }
});

it('echoes custom ranges and lets the room host clear one override before distribution', () => {
  const send = vi.fn(() => true);
  const distribute = vi.fn();
  const snapshot = hostSnapshot({ phase: 'setup', isRoomHost: true, aiSpeech: {
    preset: 'brisk', publicGap: { minSeconds: 0.5, maxSeconds: 5.25 }, ambientGap: { minSeconds: 20, maxSeconds: 30 },
  } });
  const props = { room, send, begin() {}, now: 0, confirm() {}, distribute };
  render(<SettingsPanel {...props} snapshot={snapshot} />);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: /核对并分发角色/ });
  expect(start.disabled).toBe(false);
  expect(radio('紧凑').checked).toBe(true);
  openAdvanced();
  expect(input('公聊间隔最小值（秒）').value).toBe('0.5');
  expect(input('公聊间隔最大值（秒）').value).toBe('5.25');
  expect(input('冷场接话间隔最小值（秒）').value).toBe('20');
  expect(input('冷场接话间隔最大值（秒）').value).toBe('30');
  fireEvent.click(section().getByRole('button', { name: '恢复公聊间隔默认值' }));
  expect(start.disabled).toBe(true);
  fireEvent.click(start);
  expect(distribute).not.toHaveBeenCalled();
  fireEvent.change(input('冷场接话间隔最小值（秒）'), { target: { value: '0.5' } });
  fireEvent.click(save());
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'aiSpeech', aiSpeech: {
    preset: 'brisk', ambientGap: { minSeconds: 0.5, maxSeconds: 30 },
  } });
});

it('resets the draft from a new authoritative configuration and locks it without edit authority', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true });
  const view = render(<PublicSetupPanel snapshot={snapshot} send={send} />);
  openAdvanced();
  fireEvent.click(radio('紧凑'));
  fireEvent.change(input('公聊间隔最小值（秒）'), { target: { value: '10' } });
  view.rerender(<PublicSetupPanel snapshot={{ ...snapshot, aiSpeech: { ...snapshot.aiSpeech } }} send={send} />);
  expect(radio('紧凑').checked).toBe(true);
  expect(input('公聊间隔最小值（秒）').value).toBe('10');
  const updated = { ...snapshot, aiSpeech: { preset: 'relaxed' as const, publicGap: { minSeconds: 2, maxSeconds: 7 } } };
  view.rerender(<PublicSetupPanel snapshot={updated} send={send} />);
  expect(radio('舒缓').checked).toBe(true);
  expect(input('公聊间隔最小值（秒）').value).toBe('2');
  expect(input('公聊间隔最大值（秒）').value).toBe('7');
  expect(save().disabled).toBe(true);
  fireEvent.click(radio('紧凑'));
  view.rerender(<PublicSetupPanel snapshot={{ ...updated, isRoomHost: false }} send={send} />);
  expect(section().getAllByRole('radio').every(option => (option as HTMLInputElement).disabled)).toBe(true);
  expect(section().getByText('舒缓')).toBeTruthy();
  expect(section().queryByRole('button', { name: '保存' })).toBeNull();
  view.rerender(<PublicSetupPanel snapshot={updated} send={send} />);
  expect(radio('紧凑').checked).toBe(true);
  expect(save().disabled).toBe(false);
  view.rerender(<PublicSetupPanel snapshot={{ ...updated, rolesDealt: true }} send={send} />);
  expect(section().getAllByRole('radio').every(option => (option as HTMLInputElement).disabled)).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it('keeps a non-host storyteller’s speech settings read-only alongside role preparation', () => {
  const snapshot = hostSnapshot({ phase: 'setup', isRoomHost: false, aiSpeech: { preset: 'relaxed' } });
  render(<SettingsPanel room={room} snapshot={snapshot} send={() => true} begin={() => {}} now={0} confirm={() => {}} distribute={() => {}} />);
  expect(section().getByText('舒缓')).toBeTruthy();
  expect(section().getAllByRole('radio').every(option => (option as HTMLInputElement).disabled)).toBe(true);
  expect(screen.getByRole('heading', { name: '座位与角色' })).toBeTruthy();
});

it.each([
  { snapshot: hostSnapshot({ phase: 'setup', isRoomHost: true }), tabName: '对局设置', startName: '核对并分发角色' },
  { snapshot: playerSnapshot({ phase: 'setup', isRoomHost: true }), tabName: '对局设置', startName: undefined },
  { snapshot: playerSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true, canStartGame: true }), tabName: 'AI 主持', startName: '开始对局' },
])('retains the desktop $snapshot.viewer draft in $tabName while visiting logs', ({ snapshot, tabName, startName }) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  mockResizeObserver();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
  const store = snapshotStore(snapshot);
  render(<GameRoom room={{ ...room, viewer: snapshot.viewer }} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  const navigate = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
  const start = () => screen.getByRole<HTMLButtonElement>('button', { name: startName });
  if (startName) expect(start().disabled).toBe(false);
  openAdvanced();
  fireEvent.click(radio('紧凑'));
  fireEvent.change(input('公聊间隔最小值（秒）'), { target: { value: '3' } });
  if (startName) expect(start().disabled).toBe(true);
  navigate('全局日志');
  expect(screen.queryByRole('region', { name: 'AI 发言节奏' })).toBeNull();
  navigate(tabName);
  expect(radio('紧凑').checked).toBe(true);
  expect(input('公聊间隔最小值（秒）').value).toBe('3');
  if (startName) expect(start().disabled).toBe(true);

  navigate('全局日志');
  act(() => store.replace({ ...snapshot, aiSpeech: { preset: 'relaxed' } }));
  navigate(tabName);
  expect(radio('舒缓').checked).toBe(true);
  expect(input('公聊间隔最小值（秒）').value).toBe('');
  if (startName) expect(start().disabled).toBe(false);
});

it('opens speech-only settings from the room host’s mobile navigation and removes the entry on host transfer', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 900px)', addEventListener() {}, removeEventListener() {},
  }));
  mockResizeObserver();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
  const snapshot = playerSnapshot({ phase: 'setup', isRoomHost: true });
  const store = snapshotStore(snapshot);
  render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  const navigation = within(screen.getByRole('navigation', { name: '房间主导航' }));
  fireEvent.click(navigation.getByRole('button', { name: '圆桌' }));
  fireEvent.click(navigation.getByRole('button', { name: '设置' }));
  expect(screen.queryByRole('heading', { name: '座位与角色' })).toBeNull();
  fireEvent.click(radio('紧凑'));
  fireEvent.click(save());
  expect(store.commands).toContainEqual({ type: 'aiSpeech', aiSpeech: { preset: 'brisk' } });
  act(() => store.replace({ ...snapshot, isRoomHost: false }));
  expect(navigation.queryByRole('button', { name: '设置' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'AI 发言节奏' })).toBeNull();
});
