// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RoomMembersPanel } from '../../src/features/game/room/RoomMembersPanel';
import { hostSnapshot } from '../fixtures/snapshots';
import type { RoomMember } from '../../src/features/game/model';

afterEach(cleanup);
const members: RoomMember[] = [
  { id: 'host', name: '房主', seat: null, host: true, storyteller: true, self: true },
  { id: 'bob', name: '鲍勃', seat: 2, host: false, storyteller: false, self: false },
  { id: 'alice', name: '爱丽丝', seat: 1, host: false, storyteller: false, self: false },
];
const base = {
  snapshot: hostSnapshot({ phase: 'setup', roomMembers: members }),
  canArrange: true, canKick: true, canDisband: true, canLeave: false, busy: false,
  onArrange: vi.fn(), onUnseat: vi.fn(), onKick: vi.fn(), onDisband: vi.fn(), onLeaveRoom: vi.fn(),
};

it('puts invitations above grouped members and keeps seat actions easy to find', () => {
  const onInvite = vi.fn();
  render(<RoomMembersPanel {...base} onInvite={onInvite} />);
  const list = screen.getByRole('list', { name: '房间成员列表' });
  expect(within(list).getAllByRole('listitem').map(row => row.textContent)).toEqual([
    expect.stringContaining('房主'), expect.stringContaining('爱丽丝'), expect.stringContaining('鲍勃'),
  ]);
  expect(screen.getByRole('heading', { name: '主持与观众 1' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '将鲍勃移出座位' })).toBeTruthy();
  const invite = screen.getByRole('button', { name: '邀请好友' });
  expect(invite.closest('li')).toBeNull();
  fireEvent.click(invite);
  expect(onInvite).toHaveBeenCalledOnce();
});

it('preserves keyboard focus when a member moves between seated and unseated groups', () => {
  const view = render(<RoomMembersPanel {...base} />);
  const unseat = screen.getByRole('button', { name: '将鲍勃移出座位' });
  unseat.focus();
  const updated = hostSnapshot({ phase: 'setup', roomMembers: members.map(member => member.id === 'bob' ? { ...member, seat: null } : member) });
  view.rerender(<RoomMembersPanel {...base} snapshot={updated} />);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '安排鲍勃入座' }));
});

it('reveals one member’s secondary actions at a time without triggering them', () => {
  const onKick = vi.fn();
  const onTransferHost = vi.fn();
  render(<RoomMembersPanel {...base} onKick={onKick} onTransferHost={onTransferHost} />);
  expect(screen.queryByRole('button', { name: '转让房主' })).toBeNull();
  expect(screen.queryByRole('button', { name: '将鲍勃移出房间' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '鲍勃的更多操作' }));
  expect(onKick).not.toHaveBeenCalled();
  expect(onTransferHost).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '转让房主' }));
  expect(onTransferHost).toHaveBeenCalledWith(members[1]);
  fireEvent.click(screen.getByRole('button', { name: '爱丽丝的更多操作' }));
  expect(screen.queryByRole('button', { name: '将鲍勃移出房间' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '将爱丽丝移出房间' }));
  expect(onKick).toHaveBeenCalledWith(members[2]);
});

it('keeps member management blocked while a room write is pending', () => {
  const onKick = vi.fn();
  render(<RoomMembersPanel {...base} busy onKick={onKick} />);
  fireEvent.click(screen.getByRole('button', { name: '鲍勃的更多操作' }));
  const kick = screen.getByRole('button', { name: '将鲍勃移出房间' });
  expect((kick as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '将鲍勃移出座位' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(kick);
  expect(onKick).not.toHaveBeenCalled();
});
