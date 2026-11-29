// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { snapshotSchema, type SnapshotDto } from '@ticktale/protocol';
import type { GameInformation } from '@ticktale/core';
import { journalEntry } from '../fixtures/journal';
import { GameRoom } from '../../src/features/game/GameRoom';
import { networkSnapshot, room } from '../fixtures/snapshots';

const transport = vi.hoisted(() => ({ receive: (_snapshot: SnapshotDto) => {}, status: (_status: 'connected') => {}, request: vi.fn() }));
vi.mock('../../src/shared/network', () => ({ Connection: class {
  constructor(_room: string, receive: typeof transport.receive, status: typeof transport.status) { transport.receive = receive; transport.status = status; }
  request = transport.request;
  dispose = vi.fn();
} }));

beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function projected(sourceRole: 'undertaker' | 'ravenkeeper', actualMessage: GameInformation): SnapshotDto {
  const { configuration: _privateSetup, ...base } = networkSnapshot();
  const roles = [...base.roles,
    { id: 'undertaker', name: '送葬者', icon: 'Undertaker', team: 'townsfolk' as const, enabled: true },
    { id: 'ravenkeeper', name: '守鸦人', icon: 'Ravenkeeper', team: 'townsfolk' as const, enabled: true },
    { id: 'monk', name: '僧侣', icon: 'Monk', team: 'townsfolk' as const, enabled: true },
    { id: 'baron', name: '男爵', icon: 'Baron', team: 'minion' as const, enabled: true },
  ];
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: sourceRole, channel: 'ability', actualMessage }, { day: 1 });
  transport.request.mockImplementation((request: { type: string }) => request.type === 'session.journal'
    ? Promise.resolve({ entries: [entry], head: 1, epoch: 'learn-game:seat1', hasMore: false })
    : Promise.resolve({ accepted: true }));
  return snapshotSchema.parse({ ...base, roles, room: { ...base.room, status: 'playing' },
    setup: { ...base.setup, script: { ...base.setup.script!, roles: roles.map(role => role.id) } },
    game: { id: 'learn-game', lifecycle: 'running', busy: false, phase: 'night', dayNumber: 1,
      players: Array.from({ length: 7 }, (_, index) => ({ seat: index + 1, alive: index === 0 ? sourceRole !== 'ravenkeeper' : index !== 1 })),
      self: { seat: 1, role: sourceRole, alignment: 'good' },
      journalHead: 1, journalEpoch: 'learn-game:seat1',
      decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
    },
  });
}
async function open(snapshot: SnapshotDto) {
  render(<GameRoom room={{ ...room, viewer: 'player', profile: { ...room.profile, id: 'p1' } }} onLeave={() => {}} onProfile={() => {}} />);
  await act(async () => { transport.status('connected'); transport.receive(snapshot); });
  await vi.waitFor(() => expect(screen.getByRole('dialog', { name: '收到夜晚信息' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '去查看' }));
  return screen.getByRole('region', { name: '收到的信息' });
}

it.each([
  { sourceRole: 'undertaker' as const, type: 'executedRole' as const, role: 'monk', roleName: '僧侣', text: '今天死于处决的2号 玩家2是僧侣。', summary: '今天死于处决的2号 玩家2是僧侣。' },
  { sourceRole: 'ravenkeeper' as const, type: 'playerRole' as const, role: 'baron', roleName: '男爵', text: '2号 玩家2的角色是男爵。', summary: '2号 玩家2的角色是男爵。' },
])('renders $type from canonical actual messages in the active workbench and logs', async ({ sourceRole, type, role, roleName, text, summary }) => {
  const snapshot = projected(sourceRole, { type, player: { seat: 2 }, role });
  // Public player projections supply no target identity; only the private learn payload does.
  expect(snapshot.game!.players.every(player => player.role === undefined)).toBe(true);
  const information = await open(snapshot);
  const [player, learnedRole] = within(information).getAllByRole('listitem');
  expect(within(player!).getByText('玩家2')).toBeTruthy();
  expect(within(player!).getByText('2号')).toBeTruthy();
  expect(player!.querySelector('.role-icon')).toBeNull();
  expect(within(learnedRole!).getByText(roleName)).toBeTruthy();
  expect(within(information).getByText(text)).toBeTruthy();
  expect(information.querySelectorAll('.information-token')).toHaveLength(2);
  if (sourceRole === 'ravenkeeper') expect(screen.getByRole('button', { name: /^1号，.*，死亡$/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^2号，玩家2，死亡$/ }).querySelector('.role-icon')).toBeNull();
  const personalActivity = document.querySelector('.game-timeline');
  expect(personalActivity?.textContent).toContain(summary);
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  expect(screen.getByRole('tabpanel', { name: '全局日志' }).textContent).toContain(summary);
});

it('renders noExecutionToday as an explicit empty receipt and log without fabricated role tokens', async () => {
  const information = await open(projected('undertaker', { type: 'noExecutionToday' }));
  expect(within(information).getByText('今天没有玩家死于处决。')).toBeTruthy();
  expect(within(information).queryByRole('list')).toBeNull();
  expect(document.querySelector('.game-timeline')?.textContent).toContain('今天无人死于处决。');
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  expect(screen.getByRole('tabpanel', { name: '全局日志' }).textContent).toContain('今天无人死于处决。');
});
