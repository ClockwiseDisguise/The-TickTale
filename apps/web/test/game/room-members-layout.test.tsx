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

it('puts invitations and top management controls above grouped members without collapsible drawers', () => {
  const onInvite = vi.fn();
  const aiSeats = { pick: vi.fn(), fill: vi.fn(), clear: vi.fn() };
  const { container } = render(<RoomMembersPanel {...base} aiSeats={aiSeats} onInvite={onInvite} />);
  expect(container.querySelector('details')).toBeNull();
  const toolbar = screen.getByRole('region', { name: '房间快捷管理' });
  const list = screen.getByRole('list', { name: '房间成员列表' });
  expect(toolbar.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(toolbar).getByRole('button', { name: '选择空座位添加 AI' })).toBeTruthy();
  expect(within(toolbar).getByRole('button', { name: '用 AI 填满空座位' })).toBeTruthy();
  expect(within(toolbar).getByRole('button', { name: '清除全部 AI' })).toBeTruthy();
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

it('exposes per-member management actions directly inline without extra expanders', () => {
  const onKick = vi.fn();
  const onTransferHost = vi.fn();
  render(<RoomMembersPanel {...base} onKick={onKick} onTransferHost={onTransferHost} />);
  fireEvent.click(screen.getByRole('button', { name: '将房主转让给鲍勃' }));
  expect(onTransferHost).toHaveBeenCalledWith(members[1]);
  expect(onKick).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '将爱丽丝移出房间' }));
  expect(onKick).toHaveBeenCalledWith(members[2]);
});

it('keeps member management blocked while a room write is pending', () => {
  const onKick = vi.fn();
  render(<RoomMembersPanel {...base} busy onKick={onKick} />);
  const kick = screen.getByRole('button', { name: '将鲍勃移出房间' });
  expect((kick as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '将鲍勃移出座位' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(kick);
  expect(onKick).not.toHaveBeenCalled();
});
