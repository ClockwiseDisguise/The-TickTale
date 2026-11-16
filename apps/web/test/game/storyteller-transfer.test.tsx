// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoomMembersPanel } from '../../src/features/game/room/RoomMembersPanel';
import type { RoomMember } from '../../src/features/game/model';
import { hostSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

const members: RoomMember[] = [
  { id: 'host', name: '房主', seat: null, host: true, storyteller: true, self: true },
  { id: 'bob', name: '鲍勃', seat: 2, host: false, storyteller: false, self: false },
];

const base = {
  canArrange: false, canKick: false, canDisband: false, canLeave: false, busy: false,
  onArrange: () => {}, onUnseat: () => {}, onKick: () => {}, onDisband: () => {}, onLeaveRoom: () => {}, onViewProfile: () => {},
};

it('offers member transfer and AI hosting controls during preparation', () => {
  const onTransfer = vi.fn();
  const onAi = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'human', isRoomHost: true, roomMembers: members })}
    canTransferStoryteller canUseAiStoryteller onTransferStoryteller={onTransfer} onUseAiStoryteller={onAi} />);
  fireEvent.click(screen.getByRole('button', { name: '转让说书人' }));
  expect(onTransfer).toHaveBeenCalledWith(expect.objectContaining({ id: 'bob' }));
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 说书人' }));
  expect(onAi).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '由我主持' })).toBeNull();
});

it('lets the host reclaim storyteller authority from AI', () => {
  const onTake = vi.fn();
  render(<RoomMembersPanel {...base} snapshot={hostSnapshot({ phase: 'setup', storytellerKind: 'ai', isRoomHost: true,
    roomMembers: [{ id: 'host', name: '房主', seat: 1, host: true, storyteller: false, self: true }] })}
    canTakeStoryteller onTakeStoryteller={onTake} />);
  expect(screen.getByText(/使用选择 AI 时的账号模型配置/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '由我主持' }));
  expect(onTake).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: '交给 AI 说书人' })).toBeNull();
});
