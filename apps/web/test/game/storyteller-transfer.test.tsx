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

it('lets the preparation controller switch an AI persona from the member roster', () => {
  const onSetPersona = vi.fn();
  const bot: RoomMember = { id: 'bot', name: '冷面书记', avatar: '/persona-avatar/cold-recorder.webp', seat: 3,
    aiControlled: true, personaId: 'cold-recorder', host: false, storyteller: false, self: false };
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', roomMembers: [...members, bot] })} onSetPersona={onSetPersona} />);
  fireEvent.click(screen.getByRole('button', { name: '冷面书记的更多操作' }));
  const picker = screen.getByRole('combobox', { name: '冷面书记的人设' });
  const row = picker.closest('li')!;
  expect(row.querySelector('img')?.getAttribute('src')).toBe('/persona-avatar/cold-recorder.webp');
  expect((picker as HTMLSelectElement).value).toBe('cold-recorder');
  fireEvent.change(picker, { target: { value: 'pink-elf' } });
  expect(onSetPersona).toHaveBeenCalledWith(expect.objectContaining({ id: 'bot' }), 'pink-elf');
});

it('hides the persona picker from members who cannot manage AI seats', () => {
  const bot: RoomMember = { id: 'bot', name: '冷面书记', seat: 3, aiControlled: true, personaId: 'cold-recorder',
    host: false, storyteller: false, self: false };
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', roomMembers: [...members, bot] })} />);
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('offers member transfer and AI hosting controls during preparation', () => {
  const onTransfer = vi.fn();
  const onAi = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: true, roomMembers: members })}
    canTransferStoryteller canUseAiStoryteller onTransferStoryteller={onTransfer} onUseAiStoryteller={onAi} />);
  fireEvent.click(screen.getByRole('button', { name: '鲍勃的更多操作' }));
  fireEvent.click(screen.getByRole('button', { name: '转让说书人' }));
  expect(onTransfer).toHaveBeenCalledWith(expect.objectContaining({ id: 'bob' }));
  fireEvent.click(screen.getByText('说书人身份', { selector: 'summary > span' }));
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 说书人' }));
  expect(onAi).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '由我主持' })).toBeNull();
});

it('keeps the AI handover entry for a room host who is also the storyteller', () => {
  const store = snapshotStore(hostSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'human', isRoomHost: true, roomMembers: members }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  const panel = screen.getByRole('tabpanel', { name: '房间成员' });
  fireEvent.click(within(panel).getByText('说书人身份', { selector: 'summary > span' }));
  fireEvent.click(within(panel).getByRole('button', { name: '交给 AI 说书人' }));
  expect(screen.getByRole('dialog', { name: '交给 AI 说书人' })).toBeTruthy();
});

it('lets the host reclaim storyteller authority from AI', () => {
  const onTake = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] })}
    canTakeStoryteller onTakeStoryteller={onTake} />);
  expect(screen.getByText(/使用选择 AI 时的账号模型配置/)).toBeTruthy();
  fireEvent.click(screen.getByText('说书人身份', { selector: 'summary > span' }));
  fireEvent.click(screen.getByRole('button', { name: '由我主持' }));
  expect(onTake).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '交给 AI 说书人' })).toBeNull();
});

it('offers the reclaim entry in the members panel after handing hosting to AI', () => {
  const store = snapshotStore(playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] }));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '房间成员' }));
  const panel = screen.getByRole('tabpanel', { name: '房间成员' });
  fireEvent.click(within(panel).getByText('说书人身份', { selector: 'summary > span' }));
  fireEvent.click(within(panel).getByRole('button', { name: '由我主持' }));
  expect(screen.getByRole('dialog', { name: '收回说书人' })).toBeTruthy();
});
