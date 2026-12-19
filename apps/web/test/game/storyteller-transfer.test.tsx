// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RoomMembersPanel } from '../../src/features/game/room/RoomMembersPanel';
import { GameRoom } from '../../src/features/game/GameRoom';
import type { RoomMember } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const members: RoomMember[] = [
  { id: 'host', name: '房主', seat: null, host: true, storyteller: true, self: true },
  { id: 'bob', name: '鲍勃', seat: 2, host: false, storyteller: false, self: false },
];

const base = {
  canArrange: false, canKick: false, canDisband: false, canLeave: false, busy: false,
  onArrange: () => {}, onUnseat: () => {}, onKick: () => {}, onDisband: () => {}, onLeaveRoom: () => {}, onViewProfile: () => {},
};

it('keeps only the remove action on AI member rows without persona customization controls', () => {
  const onKick = vi.fn();
  const bot: RoomMember = { id: 'bot', name: '散步回来', avatar: '/persona-avatar/11.webp', seat: 3,
    aiControlled: true, personaId: 'cold-recorder', host: false, storyteller: false, self: false };
  render(<RoomMembersPanel {...base} aiSeats={{ pick: () => {}, fill: () => {}, clear: () => {} }} onKick={onKick}
    snapshot={hostSnapshot({ phase: 'setup', roomMembers: [...members, bot] })} />);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText(/人设：/)).toBeNull();
  const remove = screen.getByRole('button', { name: '移除 AI 玩家 散步回来' });
  const row = remove.closest('li')!;
  expect(row.querySelector('img')?.getAttribute('src')).toBe('/persona-avatar/11.webp');
  expect(within(row).getAllByRole('button')).toEqual([remove]);
  fireEvent.click(remove);
  expect(onKick).toHaveBeenCalledWith(expect.objectContaining({ id: 'bot' }));
});

it('offers direct member transfer and AI hosting controls during preparation', () => {
  const onTransfer = vi.fn();
  const onAi = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: true, roomMembers: members })}
    canTransferStoryteller canUseAiStoryteller onTransferStoryteller={onTransfer} onUseAiStoryteller={onAi} />);
  fireEvent.click(screen.getByRole('button', { name: '将说书人转让给鲍勃' }));
  expect(onTransfer).toHaveBeenCalledWith(expect.objectContaining({ id: 'bob' }));
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 说书人' }));
  expect(onAi).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '由我主持' })).toBeNull();
});

it('keeps the AI handover entry for a room host in both settings and members panels', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'human', isRoomHost: true, roomMembers: members }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  // Direct switch from unified settings panel
  const settingsPanel = screen.getByRole('tabpanel', { name: '对局设置' });
  fireEvent.click(within(settingsPanel).getByRole('button', { name: '交给 AI 说书人' }));
  expect(screen.getByRole('dialog', { name: '交给 AI 说书人' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  // Direct switch from members panel without expanding any accordion
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  const panel = screen.getByRole('tabpanel', { name: '房间成员' });
  fireEvent.click(within(panel).getByRole('button', { name: '交给 AI 说书人' }));
  expect(screen.getByRole('dialog', { name: '交给 AI 说书人' })).toBeTruthy();
});

it('lets the host reclaim storyteller authority directly from AI', () => {
  const onTake = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] })}
    canTakeStoryteller onTakeStoryteller={onTake} />);
  expect(screen.getByText(/使用选择 AI 时的账号模型配置/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '由我主持' }));
  expect(onTake).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '交给 AI 说书人' })).toBeNull();
});

it('offers the reclaim entry in both AI setup and members panels after handing hosting to AI', () => {
  const store = snapshotStore(playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  // Direct reclaim from unified AI setup panel
  const aiPanel = screen.getByRole('tabpanel', { name: 'AI 主持' });
  fireEvent.click(within(aiPanel).getByRole('button', { name: '由我主持' }));
  expect(screen.getByRole('dialog', { name: '收回说书人' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  // Direct reclaim from members panel
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  const panel = screen.getByRole('tabpanel', { name: '房间成员' });
  fireEvent.click(within(panel).getByRole('button', { name: '由我主持' }));
  expect(screen.getByRole('dialog', { name: '收回说书人' })).toBeTruthy();
});

it('blocks AI handover and AI game start with a setup prompt when host has no usable AI model', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    return Response.json({ items: [] });
  }));
  const onAiSettings = vi.fn();
  const humanStore = snapshotStore(hostSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'human', isRoomHost: true, roomMembers: members }));
  const dispatchSpy = vi.spyOn(humanStore.adapter, 'dispatch');
  render(<GameRoom room={room} adapterFactory={() => humanStore.adapter} onLeave={() => {}} onProfile={() => {}} onAiSettings={onAiSettings} />);
  await screen.findByRole('button', { name: '交给 AI 说书人' });
  // Wait for the AI settings check to resolve
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  await screen.findByText(/尚未配置可用 AI 模型/);
  fireEvent.click(within(screen.getByRole('tabpanel', { name: '房间成员' })).getByRole('button', { name: '交给 AI 说书人' }));
  const dialog = screen.getByRole('dialog', { name: '需要先配置 AI 模型' });
  expect(dialog).toBeTruthy();
  expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'chooseStoryteller' }));
  fireEvent.click(within(dialog).getByRole('button', { name: '去配置 AI 模型' }));
  expect(onAiSettings).toHaveBeenCalledOnce();
  cleanup();

  const aiStore = snapshotStore(playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true, canStartGame: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] }));
  const aiDispatchSpy = vi.spyOn(aiStore.adapter, 'dispatch');
  render(<GameRoom room={room} adapterFactory={() => aiStore.adapter} onLeave={() => {}} onProfile={() => {}} onAiSettings={onAiSettings} />);
  await screen.findByText(/房主已配置可用 AI 模型/);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(screen.getByRole('dialog', { name: '需要先配置 AI 模型' })).toBeTruthy();
  expect(aiDispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'distribute' }));
});

it('allows AI handover and AI game start without personal models when platform trial is active and available', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/accounts/me/ai-settings') {
      return Response.json({
        entries: [],
        updatedAt: null,
        trial: {
          enabled: true,
          available: true,
          mode: 'trial',
          explicitMode: 'auto',
          eligible: true,
          accountQuota: 250,
          accountUsed: 0,
          accountRemaining: 250,
          siteDailyLimit: 3000,
          siteDailyUsed: 0,
          siteDailyRemaining: 3000,
          nextResetAt: Date.parse('2026-06-16T04:00:00+08:00'),
          maxAiSeats: 0,
          modelLabel: 'OpenAI · gpt-4.1-mini',
          unavailableReason: null,
        },
      });
    }
    return Response.json({ items: [] });
  }));
  const aiStore = snapshotStore(playerSnapshot({
    phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true, canStartGame: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }],
  }));
  const aiDispatchSpy = vi.spyOn(aiStore.adapter, 'dispatch');
  render(<GameRoom room={room} adapterFactory={() => aiStore.adapter} onLeave={() => {}} onProfile={() => {}} />);
  await screen.findByText(/当前 AI 来源：平台免费体验（剩余 250 \/ 250 次）/);
  fireEvent.click(screen.getByRole('button', { name: '开始对局' }));
  expect(screen.queryByRole('dialog', { name: '需要先配置 AI 模型' })).toBeNull();
  expect(aiDispatchSpy).toHaveBeenCalledWith({ type: 'distribute' });
});
