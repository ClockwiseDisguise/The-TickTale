// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CHAT_MESSAGE_MAX_CODE_POINTS, type ChatEntryDto, type ChatMessagePayloadDto, type ChatViewDto } from '@ticktale/protocol';
import { GameRoom } from '../../src/features/game/GameRoom';
import { snapshotStore } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';
import { ChatPanel } from '../../src/features/game/panels/ChatPanel';
import { hostSnapshot, room } from '../fixtures/snapshots';
import { clearRemarks, setRemarkInStore } from '../../src/features/friends/remarkStore';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

afterEach(() => { cleanup(); clearRemarks(); clearToasts(); });
const gameId = 'game-1';
it('omits the public visibility hint while retaining a labelled public countdown', async () => {
  const { chat } = fixture();
  render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, phase: 'day', dayStage: 'chat', deadline: 61000 })} chat={chat} now={1000} />);
  await screen.findByText('还没有人发言');
  expect(screen.queryByText('全体房间成员可见')).toBeNull();
  expect(screen.getByText('公聊剩余')).toBeTruthy();
  expect(screen.getByText('01:00')).toBeTruthy();
});

const snapshot = hostSnapshot({ gameId });
const sender = { accountId: 'p1', displayName: '玩家1' };
const entry = (seq: number, body: string): ChatEntryDto => ({ seq, at: 1000, sender, body });
const dayEntry = (seq: number, body: string, day: number, id = gameId): ChatEntryDto => ({ ...entry(seq, body), game: { id, day, phase: 'day' } });
function fixture() {
  const listeners = new Set<(event: ChatMessagePayloadDto) => void>();
  const chat = {
    history: vi.fn(async (peer: string | null, _offset: number): Promise<ChatViewDto> => ({
      ...(peer ? { channel: 'direct' as const, peerAccountId: peer } : { channel: 'public' as const }),
      entries: [] as ChatEntryDto[], head: 0, hasMore: false,
    })),
    send: vi.fn(async (_peer: string | null, _body: string) => {}),
    subscribe(listener: (event: ChatMessagePayloadDto) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return { chat, push: (event: ChatMessagePayloadDto) => act(() => listeners.forEach(fn => fn(event))) };
}

it('labels public speakers with their seats for humans, AI and self, leaving nonplayers unnumbered', async () => {
  const { chat } = fixture();
  const members = [
    { id: 'p1', name: '同名玩家', seat: 1, host: false, storyteller: false, self: false },
    { id: 'bot', name: '同名玩家', seat: 10, aiControlled: true, host: false, storyteller: false, self: false },
    { id: room.profile.id, name: room.profile.displayName, seat: 3, host: true, storyteller: false, self: true },
    { id: 'observer', name: '旁观者', seat: null, host: false, storyteller: false, self: false },
    { id: 'storyteller', name: '说书人', seat: null, host: false, storyteller: true, self: false },
  ];
  chat.history.mockResolvedValue({ channel: 'public', entries: members.map((member, i) => ({
    ...entry(i + 1, `发言${i + 1}`), sender: { accountId: member.id, displayName: member.name },
  })), head: members.length, hasMore: false });
  render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, roomMembers: members })} chat={chat} now={1000} />);
  await screen.findByText('发言5');
  const heading = (body: string) => screen.getByText(body).closest('.chat-message')!.querySelector('.chat-message__body > small')!;
  expect(heading('发言1').textContent).toMatch(/^1号 同名玩家/);
  expect(heading('发言2').textContent).toMatch(/^10号 同名玩家/);
  expect(heading('发言3').textContent).toMatch(/^3号 钟楼旅人（我）/);
  expect(heading('发言4').textContent).toMatch(/^旁观者/);
  expect(heading('发言5').textContent).toMatch(/^说书人/);
  expect(heading('发言1').querySelector('.game-text--seat')?.textContent).toBe('1号');
  expect(heading('发言4').querySelector('.game-text--seat')).toBeNull();
  expect(heading('发言5').querySelector('.game-text--seat')).toBeNull();
  act(() => setRemarkInStore(room.profile.id, 'p1', '好友备注'));
  expect(heading('发言1').textContent).toMatch(/^1号 好友备注/);
  act(() => setRemarkInStore(room.profile.id, 'p1', null));
  expect(heading('发言1').textContent).toMatch(/^1号 同名玩家/);
});

it('separates public daytime messages by their recorded game day, including live messages and a new game', async () => {
  const { chat, push } = fixture();
  chat.history.mockResolvedValueOnce({ channel: 'public', entries: [entry(1, '旧记录'),
    { ...dayEntry(2, '夜间提醒', 1), game: { id: gameId, day: 1, phase: 'night' } },
    dayEntry(3, '首日第一条', 1), dayEntry(4, '首日第二条', 1), dayEntry(5, '次日第一条', 2)], head: 5, hasMore: false });
  render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, round: 9 })} chat={chat} now={1000} />);
  await screen.findByText('次日第一条');
  expect(screen.getAllByRole('separator').map(separator => separator.textContent)).toEqual(['第一天', '第二天']);
  expect(screen.getByRole('separator', { name: '第一天' }).nextElementSibling?.textContent).toContain('首日第一条');
  push({ channel: 'public', entry: dayEntry(6, '次日补充', 2) });
  push({ channel: 'public', entry: dayEntry(6, '次日补充', 2) });
  expect(screen.getAllByRole('separator')).toHaveLength(2);
  expect(screen.getAllByText('次日补充')).toHaveLength(1);
  push({ channel: 'public', entry: dayEntry(7, '第十一日发言', 11) });
  expect(screen.getByRole('separator', { name: '第十一天' })).toBeTruthy();
  push({ channel: 'public', entry: dayEntry(8, '新对局的首日', 1, 'another-game') });
  expect(screen.getAllByRole('separator', { name: '第一天' })).toHaveLength(2);
});

it('does not add public day separators to private conversations', async () => {
  const { chat } = fixture();
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  await screen.findByText('还没有人发言');
  chat.history.mockResolvedValueOnce({ channel: 'direct', peerAccountId: 'p1',
    entries: [{ ...dayEntry(1, '私聊内容', 1), recipient: { accountId: room.profile.id, displayName: room.profile.displayName } }], head: 1, hasMore: false });
  fireEvent.click(screen.getByRole('button', { name: /玩家1/ }));
  await screen.findByText('私聊内容');
  expect(screen.queryByRole('separator')).toBeNull();
});

it('tracks unread channels while the panel is hidden and clears only the channel opened', async () => {
  const { chat, push } = fixture();
  const onUnreadChange = vi.fn();
  const props = { room, snapshot, chat, now: 1000, onUnreadChange };
  const ownSender = { accountId: room.profile.id, displayName: room.profile.displayName };
  const view = render(<ChatPanel {...props} visible={false} />);
  expect(chat.history).not.toHaveBeenCalled();
  push({ channel: 'public', entry: { ...entry(1, '自己的消息'), sender: ownSender } });
  expect(onUnreadChange).not.toHaveBeenCalledWith(true);
  push({ channel: 'public', entry: entry(2, '公聊新消息') });
  expect(onUnreadChange).toHaveBeenLastCalledWith(true);
  push({ channel: 'direct', entry: { ...entry(1, '私聊新消息'), recipient: ownSender } });
  view.rerender(<ChatPanel {...props} visible />);
  await screen.findByRole('textbox', { name: '发给大群聊' });
  expect(onUnreadChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: /玩家1/ }));
  expect(onUnreadChange).toHaveBeenLastCalledWith(false);
});

it('keeps pasted lines readable and only sends on Enter after IME composition', async () => {
  const { chat } = fixture();
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  await screen.findByRole('heading', { name: '还没有人发言' });
  const input = screen.getByRole('textbox', { name: '发给大群聊' });
  fireEvent.change(input, { target: { value: '1 号已发言\n2 号待确认' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(chat.send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(chat.send).toHaveBeenCalledWith(null, '1 号已发言 2 号待确认'));
  expect(chat.send).toHaveBeenCalledTimes(1);
});

it('shows the character count and blocks oversized messages', async () => {
  const { chat } = fixture();
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  await screen.findByRole('heading', { name: '还没有人发言' });
  const input = screen.getByRole('textbox', { name: '发给大群聊' });
  const threshold = Math.floor(CHAT_MESSAGE_MAX_CODE_POINTS * 0.8);
  expect(screen.getByText(`0 / ${CHAT_MESSAGE_MAX_CODE_POINTS}`)).toBeTruthy();
  fireEvent.change(input, { target: { value: '钟'.repeat(threshold - 1) } });
  expect(screen.getByText(`${threshold - 1} / ${CHAT_MESSAGE_MAX_CODE_POINTS}`)).toBeTruthy();
  fireEvent.change(input, { target: { value: '钟'.repeat(threshold) } });
  expect(screen.getByText(`${threshold} / ${CHAT_MESSAGE_MAX_CODE_POINTS}`)).toBeTruthy();
  fireEvent.change(input, { target: { value: '钟'.repeat(CHAT_MESSAGE_MAX_CODE_POINTS + 1) } });
  expect(screen.getByText('消息超过字数上限')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true);
});

it('reveals the authorized evil group and isolates its messages and draft from public chat', async () => {
  const { chat, push } = fixture();
  const props = { room, snapshot, chat, now: 1000 };
  const view = render(<ChatPanel {...props} />);
  expect(screen.queryByRole('button', { name: /邪恶方群组/ })).toBeNull();
  const evilChat = { members: [{ accountId: 'p1', displayName: '玩家1' }, { accountId: 'p2', displayName: '玩家2' }] };
  view.rerender(<ChatPanel {...props} snapshot={{ ...snapshot, evilChat }} />);
  const groupEntry: ChatEntryDto = { ...dayEntry(1, '群内计划', 1), group: 'evil' };
  push({ channel: 'evil', entry: groupEntry });
  expect(screen.queryByText('群内计划')).toBeNull();
  chat.history.mockResolvedValueOnce({ channel: 'evil', entries: [groupEntry], head: 1, hasMore: false });
  fireEvent.click(screen.getByRole('button', { name: /邪恶方群组/ }));
  expect(await screen.findByText('群内计划')).toBeTruthy();
  expect(screen.queryByRole('separator')).toBeNull();
  expect(screen.getByText('仅首日群成员与说书人可见')).toBeTruthy();
  const input = screen.getByRole('textbox', { name: '发给邪恶方群组' });
  fireEvent.change(input, { target: { value: '群内回复' } });
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(chat.send).toHaveBeenCalledWith('@evil', '群内回复'));
  fireEvent.click(screen.getByRole('button', { name: /大群聊/ }));
  expect(screen.queryByText('群内计划')).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
});

it.each([false, true])('silently synchronizes after sending without inserting a loading row (existing messages: %s)', async existing => {
  const { chat, push } = fixture();
  chat.history.mockResolvedValueOnce({ channel: 'public', entries: existing ? [entry(1, '已有消息')] : [], head: existing ? 1 : 0, hasMore: false });
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  const original = existing ? await screen.findByText('已有消息') : await screen.findByRole('heading', { name: '还没有人发言' });
  await waitFor(() => expect(screen.queryByText('正在读取消息…')).toBeNull());
  let finish!: (page: Awaited<ReturnType<typeof chat.history>>) => void;
  chat.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '新发送的消息' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(chat.history).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('正在读取消息…')).toBeNull();
  expect(original.isConnected).toBe(true);
  const message = { ...entry(existing ? 2 : 1, '新发送的消息'), sender: { accountId: room.profile.id, displayName: room.profile.displayName } };
  push({ channel: 'public', entry: message });
  await act(async () => { finish({ channel: 'public', entries: [message], head: message.seq, hasMore: false }); });
  expect(screen.getAllByText('新发送的消息')).toHaveLength(1);
});

it('keeps messages mounted while reconnecting and loads an unvisited channel with initial feedback', async () => {
  const { chat } = fixture();
  chat.history.mockResolvedValueOnce({ channel: 'public', entries: [entry(1, '重连前的消息')], head: 1, hasMore: false });
  const props = { room, snapshot, chat, now: 1000 };
  const view = render(<ChatPanel {...props} />);
  const original = await screen.findByText('重连前的消息');
  view.rerender(<ChatPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, connection: 'disconnected' } }} />);
  let finish!: (page: Awaited<ReturnType<typeof chat.history>>) => void;
  chat.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  view.rerender(<ChatPanel {...props} />);
  expect(original.isConnected).toBe(true);
  expect(screen.queryByText('正在读取消息…')).toBeNull();
  await act(async () => { finish({ channel: 'public', entries: [entry(1, '重连前的消息')], head: 1, hasMore: false }); });
  chat.history.mockImplementationOnce(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole('button', { name: /玩家2/ }));
  expect(screen.getByText('正在读取消息…')).toBeTruthy();
  expect(screen.queryByText('重连前的消息')).toBeNull();
});

it('loads earlier messages through the existing control without inserting a status row', async () => {
  const { chat } = fixture();
  chat.history.mockResolvedValueOnce({ channel: 'public', entries: [entry(101, '最新一页')], head: 101, hasMore: false });
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  const message = await screen.findByText('最新一页');
  let finish!: (page: Awaited<ReturnType<typeof chat.history>>) => void;
  chat.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const older = screen.getByRole('button', { name: '查看更早消息' });
  fireEvent.click(older);
  expect(screen.getByRole('button', { name: '正在读取…' })).toBe(older);
  expect(screen.queryByText('正在读取消息…')).toBeNull();
  expect(message.isConnected).toBe(true);
  await act(async () => { finish({ channel: 'public', entries: [entry(1, '更早的发言')], head: 101, hasMore: true }); });
  expect(screen.getByText('更早的发言')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '查看更早消息' })).toBeNull();
});

it('merges push received during history, scopes private messages and recovers the active channel on reconnect', async () => {
  const { chat, push } = fixture();
  let finish!: (page: Awaited<ReturnType<typeof chat.history>>) => void;
  chat.history.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const props = { room, snapshot, chat, now: 1000 };
  const view = render(<ChatPanel {...props} />);
  expect(chat.history).toHaveBeenCalledWith(null, 0);
  push({ channel: 'public', entry: entry(2, '第二条公聊') });
  await act(async () => { finish({ channel: 'public', entries: [entry(1, '第一条公聊'), entry(2, '第二条公聊')], head: 2, hasMore: false }); });
  expect(screen.getAllByText('第二条公聊')).toHaveLength(1);
  expect(screen.getByText('第一条公聊')).toBeTruthy();
  push({ channel: 'direct', entry: { ...entry(1, '私聊内容'), recipient: { accountId: 'host', displayName: '主持' } } });
  expect(screen.queryByText('私聊内容')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /玩家1/ }));
  await waitFor(() => expect(chat.history).toHaveBeenCalledWith('p1', 0));
  expect(screen.queryByText('第一条公聊')).toBeNull();
  view.rerender(<ChatPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, connection: 'disconnected' } }} />);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true);
  const privateEntry = { ...entry(1, '掉线期间'), recipient: { accountId: 'host', displayName: '主持' } };
  chat.history.mockResolvedValueOnce({ channel: 'direct', peerAccountId: 'p1', entries: [privateEntry], head: 1, hasMore: false });
  view.rerender(<ChatPanel {...props} />);
  expect(await screen.findByText('掉线期间')).toBeTruthy();
});

it('opens the latest page of a long conversation and prepends earlier messages without duplicates', async () => {
  const { chat } = fixture();
  const all = Array.from({ length: 204 }, (_, i) => dayEntry(i + 1, '发言 ' + (i + 1), i < 160 ? 1 : 2));
  chat.history.mockImplementation(async (_peer, offset) => ({
    channel: 'public', entries: all.slice(offset, offset + 100), head: 204, hasMore: offset + 100 < 204,
  }));
  render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
  expect(await screen.findByText('发言 204')).toBeTruthy();
  expect(screen.getAllByRole('separator').map(separator => separator.textContent)).toEqual(['第一天', '第二天']);
  expect(screen.queryByText('发言 104')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看更早消息' }));
  expect(await screen.findByText('发言 104')).toBeTruthy();
  expect(screen.getAllByText('发言 105')).toHaveLength(1);
  expect(screen.getAllByRole('separator', { name: '第一天' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '查看更早消息' }));
  expect(await screen.findByText('发言 1')).toBeTruthy();
  expect(screen.getAllByRole('separator', { name: '第一天' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '查看更早消息' })).toBeNull();
});

it('keeps a rejected direct draft out of public chat and sends the normalized text to the selected peer', async () => {
  const { chat } = fixture();
  chat.send.mockRejectedValueOnce(new Error('操作过于频繁，请稍后再试'));
  render(<><ToastViewport /><ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} /></>);
  fireEvent.click(screen.getByRole('button', { name: /玩家2/ }));
  const input = screen.getByRole<HTMLInputElement>('textbox');
  fireEvent.change(input, { target: { value: '  你好  ' } });
  const send = screen.getByRole<HTMLButtonElement>('button', { name: '发送' });
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  expect((await screen.findByText('操作过于频繁，请稍后再试')).closest('.toast--error')).toBeTruthy();
  expect(input.value).toBe('  你好  ');
  expect(chat.send).toHaveBeenCalledWith('p2', '你好');
  fireEvent.click(screen.getByRole('button', { name: /大群聊/ }));
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: /玩家2/ }));
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('  你好  ');
});

it('signals the channel for nonempty edits including composition without transmitting draft text', async () => {
  const { chat } = fixture(); const typing = vi.fn();
  render(<ChatPanel room={room} snapshot={snapshot} chat={{ ...chat, noteTyping: typing }} now={1000} />);
  let input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'first' } });
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'composing' } });
  fireEvent.compositionEnd(input);
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: 'new' } });
  expect(typing.mock.calls).toEqual([[undefined], [undefined], [undefined]]);
  fireEvent.click(screen.getByRole('button', { name: /玩家2/ }));
  input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'private' } });
  expect(typing.mock.calls).toEqual([[undefined], [undefined], [undefined], ['p2']]);
  await act(async () => {});
});

it('keeps multiplayer public editing local without an optional typing callback', async () => {
  const { chat } = fixture();
  const store = snapshotStore(snapshot);
  store.adapter.chat = chat;
  const traffic: unknown[] = [];
  vi.stubGlobal('fetch', (...args: unknown[]) => {
    if (args[0] === '/api/avatar-frames' || args[0] === '/api/bubble-themes' || args[0] === '/api/card-backs') return Promise.reject(new Error('catalogs not needed'));
    if (args[0] === '/api/friends') return Promise.reject(new Error('remarks not needed'));
    traffic.push(args);
    return Promise.reject(new Error('unexpected traffic'));
  });
  mockResizeObserver();
  try {
    render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: '聊天室' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'local public draft' } });
    await act(async () => {});
    expect(traffic).toEqual([]);
    expect(chat.send).not.toHaveBeenCalled();
    expect(store.commands).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

it('shows current player avatars beside public and direct messages, including the viewer avatar', async () => {
  const { chat } = fixture();
  const playerAvatar = '/api/avatars/p1/0123456789abcdef.png';
  const selfAvatar = '/api/avatars/host/fedcba9876543210.webp';
  const messages = [entry(1, '来自玩家的消息'), { ...entry(2, '我发送的消息'), sender: { accountId: room.profile.id, displayName: room.profile.displayName } }];
  chat.history.mockImplementation(async peer => ({ ...(peer ? { channel: 'direct' as const, peerAccountId: peer } : { channel: 'public' as const }),
    entries: peer ? messages.map(message => ({ ...message, recipient: message.sender.accountId === room.profile.id ? sender : { accountId: room.profile.id, displayName: room.profile.displayName } })) : messages,
    head: 2, hasMore: false }));
  const withAvatars = hostSnapshot({ gameId, roomMembers: snapshot.roomMembers.map(member => member.id === 'p1' ? { ...member, avatar: playerAvatar } : member) });
  render(<ChatPanel room={{ ...room, profile: { ...room.profile, avatar: selfAvatar } }} snapshot={withAvatars} chat={chat} now={1000} />);
  const playerMessage = await screen.findByText('来自玩家的消息');
  expect(playerMessage.closest('.chat-message')?.querySelector('img')?.getAttribute('src')).toBe(playerAvatar);
  expect(screen.getByText('我发送的消息').closest('.chat-message')?.querySelector('img')?.getAttribute('src')).toBe(selfAvatar);
  expect(screen.getByRole('button', { name: /玩家1/ }).querySelector('img')?.getAttribute('src')).toBe(playerAvatar);
  fireEvent.click(screen.getByRole('button', { name: /玩家1/ }));
  expect((await screen.findByText('来自玩家的消息')).closest('.chat-message')?.querySelector('img')?.getAttribute('src')).toBe(playerAvatar);
});

it('uses complete seat numbers for explicitly controlled AI and keeps human avatars even with AI-like names', async () => {
  const { chat } = fixture();
  const humanAvatar = '/api/avatars/p1/0123456789abcdef.png';
  const members = [
    { id: 'p1', name: 'AI 玩家1', avatar: humanAvatar, seat: 1, aiControlled: false, host: false, storyteller: false, self: false },
    { id: 'p10', name: '钟楼旅人', seat: 10, aiControlled: true, host: false, storyteller: false, self: false },
  ];
  chat.history.mockResolvedValue({ channel: 'public', entries: [
    { ...entry(1, '真人消息'), sender: { accountId: 'p1', displayName: 'AI 玩家1' } },
    { ...entry(2, '十号消息'), sender: { accountId: 'p10', displayName: '钟楼旅人' } },
  ], head: 2, hasMore: false });
  render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, roomMembers: members })} chat={chat} now={1000} />);
  const botMessage = (await screen.findByText('十号消息')).closest('.chat-message')!;
  expect(botMessage.querySelector('.avatar')?.textContent).toBe('10');
  expect(botMessage.querySelector('img')).toBeNull();
  expect(screen.getByRole('button', { name: /钟楼旅人/ }).querySelector('.avatar')?.textContent).toBe('10');
  expect(screen.getByText('真人消息').closest('.chat-message')?.querySelector('img')?.getAttribute('src')).toBe(humanAvatar);
});

it('shows an independently assigned AI avatar and keeps the seat badge when none is assigned', async () => {
  const { chat } = fixture();
  const members = [
    { id: 'bot', name: '小桃子', avatar: '/persona-avatar/3.jpg', seat: 3, aiControlled: true, host: false, storyteller: false, self: false },
    { id: 'bot2', name: '老周', seat: 4, aiControlled: true, host: false, storyteller: false, self: false },
  ];
  chat.history.mockResolvedValue({ channel: 'public', entries: [
    { ...entry(1, '编号头像'), sender: { accountId: 'bot', displayName: '小桃子' } },
    { ...entry(2, '无头像'), sender: { accountId: 'bot2', displayName: '老周' } },
  ], head: 2, hasMore: false });
  render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, roomMembers: members })} chat={chat} now={1000} />);
  expect((await screen.findByText('编号头像')).closest('.chat-message')?.querySelector('img')?.getAttribute('src')).toBe('/persona-avatar/3.jpg');
  const fallback = (await screen.findByText('无头像')).closest('.chat-message')!;
  expect(fallback.querySelector('img')).toBeNull();
  expect(fallback.querySelector('.avatar')?.textContent).toBe('4');
});

it('reads a departed sender avatar from the public profile and falls back to initials when it fails', async () => {
  const { chat } = fixture();
  const avatar = '/api/avatars/departed/0123456789abcdef.png';
  chat.history.mockResolvedValue({ channel: 'public', entries: [
    { ...entry(1, '离开前的消息'), sender: { accountId: 'departed', displayName: '旧友' } },
  ], head: 1, hasMore: false });
  vi.stubGlobal('fetch', (...args: unknown[]) => {
    if (args[0] === '/api/accounts/departed/profile') return Promise.resolve(new Response(JSON.stringify({
      visible: true, recordsHidden: false,
      profile: { id: 'departed', username: 'old_friend', displayName: '旧友', avatar, avatarFrameId: 'gold', createdAt: 1 },
    })));
    return Promise.reject(new Error('unexpected traffic'));
  });
  try {
    render(<ChatPanel room={room} snapshot={snapshot} chat={chat} now={1000} />);
    const message = (await screen.findByText('离开前的消息')).closest('.chat-message')!;
    await waitFor(() => expect(message.querySelector('img')?.getAttribute('src')).toBe(avatar));
    fireEvent.error(message.querySelector('img')!);
    expect(message.querySelector('.avatar')?.textContent).toBe('旧');
  } finally { vi.unstubAllGlobals(); }
});

it('renders avatar frames from the shared catalog on messages and contacts', async () => {
  const { chat } = fixture();
  const frameUrl = '/api/avatar-frames/gold/0123456789abcdef.png';
  const member = { id: 'p1', name: '玩家1', avatar: '/api/avatars/p1/0123456789abcdef.png', avatarFrameId: 'gold', seat: 1, aiControlled: false, host: false, storyteller: false, self: false };
  chat.history.mockResolvedValue({ channel: 'public', entries: [
    entry(1, '戴框消息'),
  ], head: 1, hasMore: false });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ frames: [{ id: 'gold', name: '鎏金边框', url: frameUrl, disabled: false }] })));
  try {
    render(<ChatPanel room={room} snapshot={hostSnapshot({ gameId, roomMembers: [member] })} chat={chat} now={1000} />);
    const message = await screen.findByText('戴框消息');
    await waitFor(() => expect(message.closest('.chat-message')?.querySelector('.framed-avatar__frame')?.getAttribute('src')).toBe(frameUrl));
    expect(screen.getByRole('button', { name: /玩家1/ }).querySelector('.framed-avatar__frame')?.getAttribute('src')).toBe(frameUrl);
  } finally { vi.unstubAllGlobals(); }
});

it('renders bubble themes from the room projection, own profile, and departed profile', async () => {
  const { chat } = fixture();
  const bubbleUrl = '/api/bubble-themes/bubble_gold/0123456789abcdef.png';
  const bubbleTheme = { id: 'bubble_gold', name: '花边信纸', url: bubbleUrl, width: 325, height: 150,
    slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620, textColor: '#294643', disabled: true };
  const members = [
    { id: 'p1', name: '玩家1', bubbleThemeId: 'bubble_gold', seat: 1, aiControlled: false, host: false, storyteller: false, self: false },
    { id: 'p2', name: '玩家2', bubbleThemeId: 'retired', seat: 2, aiControlled: false, host: false, storyteller: false, self: false },
  ];
  chat.history.mockResolvedValue({ channel: 'public', entries: [
    { ...entry(1, '房间成员气泡'), sender: { accountId: 'p1', displayName: '玩家1' } },
    { ...entry(2, '未知主题'), sender: { accountId: 'p2', displayName: '玩家2' } },
    { ...entry(3, '我的气泡'), sender: { accountId: room.profile.id, displayName: room.profile.displayName } },
    { ...entry(4, '离开者的气泡'), sender: { accountId: 'gone_bubble', displayName: '旧友' } },
  ], head: 4, hasMore: false });
  vi.stubGlobal('fetch', (path: string) => {
    if (path === '/api/bubble-themes') return Promise.resolve(new Response(JSON.stringify({ themes: [bubbleTheme] })));
    if (path === '/api/avatar-frames') return Promise.resolve(new Response(JSON.stringify({ frames: [] })));
    if (path === '/api/accounts/gone_bubble/profile') return Promise.resolve(new Response(JSON.stringify({
      visible: true, recordsHidden: false,
      profile: { id: 'gone_bubble', username: 'gone', displayName: '旧友', avatar: null, avatarFrameId: null, bubbleThemeId: 'bubble_gold', createdAt: 1 },
    })));
    return Promise.reject(new Error('unexpected traffic: ' + path));
  });
  try {
    render(<ChatPanel room={{ ...room, profile: { ...room.profile, bubbleThemeId: 'bubble_gold' } }}
      snapshot={hostSnapshot({ gameId, roomMembers: members })} chat={chat} now={1000} />);
    const themedText = await screen.findByText('房间成员气泡', { selector: '.bubble-art__text' });
    const themed = themedText.closest('p')!;
    expect(themed.className).toBe('chat-bubble bubble-art');
    expect(themed.style.minWidth).not.toBe('');
    expect(themed.style.getPropertyValue('--bt-src')).toBe(`url("${bubbleUrl}")`);
    expect(themed.style.getPropertyValue('--bt-slice')).toBe('50 62 40 112 fill');
    expect(themed.style.getPropertyValue('--bt-width')).toContain('var(--bs-fit, 1)');
    expect(screen.getByText('未知主题').className).toBe('');
    await waitFor(() => expect(screen.getByText('我的气泡', { selector: '.bubble-art__text' }).closest('p')?.className).toBe('chat-bubble bubble-art'));
    await waitFor(() => expect(screen.getByText('离开者的气泡', { selector: '.bubble-art__text' }).closest('p')?.className).toBe('chat-bubble bubble-art'));
  } finally { vi.unstubAllGlobals(); }
});
