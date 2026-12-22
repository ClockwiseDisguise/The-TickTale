// @vitest-environment jsdom
import { Profiler, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ChatEntryDto, ChatMessagePayloadDto, ChatViewDto } from '@ticktale/protocol';
import { ChatPanel } from '../../src/features/game/panels/ChatPanel';
import { createRoomTime } from '../../src/features/game/roomTime';
import { hostSnapshot, room } from '../fixtures/snapshots';

const snapshot = hostSnapshot({ gameId: 'mobile-chat' });
const sender = { accountId: 'p1', displayName: '玩家1' };
const self = { accountId: room.profile.id, displayName: room.profile.displayName };
const message = (seq: number, body: string, direct = false): ChatEntryDto => ({ seq, body, at: 1000 + seq, sender, ...(direct ? { recipient: self } : {}) });

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-width: 900px)', addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', async (path: string) => Response.json(path === '/api/avatar-frames' ? { frames: [] } : { themes: [] }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function fixture(pages = new Map<string | null, ChatEntryDto[]>()) {
  const listeners = new Set<(event: ChatMessagePayloadDto) => void>();
  const chat = {
    async history(peer: string | null): Promise<ChatViewDto> {
      const entries = pages.get(peer) ?? [];
      return { ...(peer === null ? { channel: 'public' as const } : { channel: 'direct' as const, peerAccountId: peer }), entries, head: entries.at(-1)?.seq ?? 0, hasMore: false };
    },
    async send() {},
    subscribe(listener: (event: ChatMessagePayloadDto) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return { chat, push(event: ChatMessagePayloadDto) { act(() => listeners.forEach(listener => listener(event))); } };
}

function list() { return within(screen.getByRole('navigation', { name: '对话列表' })); }
function enter(name = '大群聊') { fireEvent.click(list().getByRole('button', { name: '进入对话：' + name })); }
function back() { fireEvent.click(screen.getByRole('button', { name: '返回对话列表' })); }

it('stops hidden and paused chat countdowns and catches up when a conversation reopens', async () => {
  const { chat } = fixture();
  const now = createRoomTime(1_000);
  const commits = vi.fn();
  const panel = (paused: boolean) => <Profiler id="conversations" onRender={commits}>
    <ChatPanel room={room} snapshot={hostSnapshot({ phase: 'day', dayStage: 'chat', deadline: 21_000, paused })} chat={chat} now={now} />
  </Profiler>;
  const view = render(panel(false));
  enter();
  await screen.findByRole('textbox', { name: '发给大群聊' });
  expect(screen.getByText('00:20')).toBeTruthy();
  back();
  enter('玩家1');
  await screen.findByRole('textbox', { name: '发给玩家1' });
  back();
  commits.mockClear();
  act(() => now.update(2_000));
  expect(commits).not.toHaveBeenCalled();
  enter('玩家1');
  expect(screen.getByText('00:19')).toBeTruthy();
  view.rerender(panel(true));
  expect(screen.getByText('暂停')).toBeTruthy();
  commits.mockClear();
  act(() => now.update(3_000));
  expect(commits).not.toHaveBeenCalled();
  view.rerender(panel(false));
  expect(screen.getByText('00:18')).toBeTruthy();
});

it('opens the swiped row and returns without marking the list, ignoring scrolls and the composer', async () => {
  const { chat } = fixture();
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  const swipe = (target: Element, dx: number, dy = 0) => {
    fireEvent.touchStart(target, { touches: [{ clientX: 150, clientY: 100 }] });
    fireEvent.touchEnd(target, { touches: [], changedTouches: [{ clientX: 150 + dx, clientY: 100 + dy }] });
  };
  const row = list().getByRole('button', { name: '进入对话：玩家1' });
  swipe(row, -75, 120);
  swipe(row, -15);
  swipe(row, 100);
  expect(list().getByText('玩家1')).toBeTruthy();
  swipe(list().getByText('玩家1'), -100, 8);
  const input = await screen.findByRole('textbox', { name: '发给玩家1' });
  fireEvent.change(input, { target: { value: '草稿' } });
  swipe(input, 90);
  swipe(screen.getByRole('heading', { name: '玩家1' }), 90);
  expect(document.activeElement).toBe(row);
  expect(row.parentElement?.querySelector('.is-active, .selection-rail, [aria-pressed]')).toBeNull();
  enter('玩家1');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给玩家1' }).value).toBe('草稿');
});

it('starts on the conversation list and clears unread only when that conversation is entered', async () => {
  const { chat, push } = fixture();
  function Harness() {
    const [unread, setUnread] = useState(false);
    return <><output aria-label="聊天室未读状态">{unread ? '有未读' : '无未读'}</output><ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} onUnreadChange={setUnread} /></>;
  }
  render(<Harness />);
  expect(screen.queryByRole('textbox', { name: '发给大群聊' })).toBeNull();
  push({ channel: 'public', entry: message(1, '公聊新消息') });
  push({ channel: 'direct', entry: message(1, '私聊新消息', true) });
  expect(screen.getByLabelText('聊天室未读状态').textContent).toBe('有未读');
  expect(within(list().getByRole('button', { name: '进入对话：大群聊' })).getByLabelText('有新消息')).toBeTruthy();
  enter();
  await screen.findByRole('textbox', { name: '发给大群聊' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '返回对话列表' }));
  expect(screen.getByLabelText('聊天室未读状态').textContent).toBe('有未读');
  back();
  push({ channel: 'public', entry: message(2, '列表打开时的公聊消息') });
  expect(within(list().getByRole('button', { name: '进入对话：大群聊' })).getByLabelText('有新消息')).toBeTruthy();
  enter('玩家1');
  await screen.findByRole('textbox', { name: '发给玩家1' });
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '返回对话列表' }));
  back();
  enter();
  await waitFor(() => expect(screen.getByLabelText('聊天室未读状态').textContent).toBe('无未读'));
});

it('preserves separate drafts and the reading position while returning through the list', async () => {
  const pages = new Map<string | null, ChatEntryDto[]>([
    [null, Array.from({ length: 12 }, (_, index) => message(index + 1, `公聊消息${index + 1}`))],
    ['p1', [message(1, '私聊消息1', true)]],
  ]);
  const { chat, push } = fixture(pages);
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  enter();
  await screen.findByText('公聊消息1');
  const region = screen.getByRole('region', { name: '大群聊聊天记录' });
  const messages = region.querySelector<HTMLDivElement>('.chat-messages')!;
  Object.defineProperties(messages, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } });
  messages.scrollTop = 120;
  fireEvent.scroll(messages);
  fireEvent.change(screen.getByRole('textbox', { name: '发给大群聊' }), { target: { value: '公聊草稿' } });
  back();
  expect(document.activeElement).toBe(list().getByRole('button', { name: '进入对话：大群聊' }));
  Object.defineProperties(messages, { scrollHeight: { configurable: true, value: 0 }, clientHeight: { configurable: true, value: 0 } });
  messages.scrollTop = 0;
  fireEvent.scroll(messages);
  enter('玩家1');
  await screen.findByRole('textbox', { name: '发给玩家1' });
  fireEvent.change(screen.getByRole('textbox', { name: '发给玩家1' }), { target: { value: '私聊草稿' } });
  push({ channel: 'public', entry: message(13, '后台收到的公聊消息') });
  back();
  Object.defineProperties(messages, { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } });
  enter();
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给大群聊' }).value).toBe('公聊草稿');
  expect(screen.getByRole('region', { name: '大群聊聊天记录' }).querySelector('.chat-messages')!.scrollTop).toBe(120);
  expect(within(screen.getByRole('region', { name: '大群聊聊天记录' })).queryByText('正在读取消息…')).toBeNull();
  expect(within(screen.getByRole('region', { name: '大群聊聊天记录' })).getByText('后台收到的公聊消息')).toBeTruthy();
  back();
  enter('玩家1');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给玩家1' }).value).toBe('私聊草稿');
});

it('keeps a departed conversation available for reading with sending disabled', async () => {
  const { chat } = fixture();
  const view = render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  enter('玩家1');
  fireEvent.change(await screen.findByRole('textbox', { name: '发给玩家1' }), { target: { value: '未发送草稿' } });
  back();
  view.rerender(<ChatPanel room={room} snapshot={{ ...snapshot, roomMembers: snapshot.roomMembers.filter(member => member.id !== 'p1') }} chat={chat} now={1000} />);
  expect(list().getByText('已离开')).toBeTruthy();
  enter('玩家1');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给玩家1' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给玩家1' }).value).toBe('未发送草稿');
});

it('clears retained conversations and drafts when the room identity changes', async () => {
  const { chat } = fixture(new Map([['p1', [message(1, '旧身份私聊', true)]]]));
  const view = render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  enter('玩家1');
  await screen.findByText('旧身份私聊');
  fireEvent.change(screen.getByRole('textbox', { name: '发给玩家1' }), { target: { value: '旧身份草稿' } });
  const next = fixture();
  view.rerender(<ChatPanel room={{ ...room, id: 'another-room', profile: { ...room.profile, id: 'another-owner' } }} snapshot={snapshot} chat={next.chat} now={1000} />);
  expect(screen.queryByText('旧身份私聊')).toBeNull();
  enter('玩家1');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '发给玩家1' }).value).toBe('');
});
