// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('renders Puzzlemaster private visit as a daytime ActionCard in MyRolePanel', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const targetId = base.seats[1]!.id;
  const begin: BeginSelection = (request) => request.complete([targetId]);
  const snapshot = { ...base, myRole: { roleId: 'Puzzlemaster', faction: 'good' as const } };

  render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择猜测的醉酒玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: '提交醉酒猜测' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'privateVisit', key: 'puzzlemaster', id: targetId, intentId: expect.any(String),
  }));
});

it('renders Goblin claim card during own debate and Cultleader ceremony card during day', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'debate', round: 1 });
  const selfId = base.seats[0]!.id;
  const goblinSnap = {
    ...base,
    selfSeatId: selfId,
    myRole: { roleId: 'Goblin', faction: 'evil' as const },
    nomination: { actorId: base.seats[1]!.id, targetId: selfId, order: [], cursor: 0, votes: {} },
  };
  render(<MyRolePanel room={playerRoom} snapshot={goblinSnap} send={send} begin={() => {}} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开宣称自己是哥布林' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'goblin' }));

  cleanup();
  send.mockClear();
  const cultSnap = { ...base, dayStage: 'chat' as const, myRole: { roleId: 'Cultleader', faction: 'good' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={cultSnap} send={send} begin={() => {}} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '发起邪教加入仪式' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'cultleader' }));
});

it('renders Alsaahir teamGuess card, Psychopath chat kill card, and Minion Damsel guess card', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const s2 = base.seats[1]!.id;
  const begin: BeginSelection = (request) => request.complete([s2]);

  const alsaahirSnap = { ...base, myRole: { roleId: 'Alsaahir', faction: 'good' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={alsaahirSnap} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择邪恶玩家/ }));
  fireEvent.click(screen.getByRole('radio', { name: '恶魔' }));
  fireEvent.click(screen.getByRole('button', { name: '加入' }));
  fireEvent.click(screen.getByRole('button', { name: /公开指出邪恶/ }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'alsaahirClaim',
    teamGuesses: [{ id: s2, team: 'demon' }],
  }));

  cleanup();
  send.mockClear();
  const psychoSnap = { ...base, myRole: { roleId: 'Psychopath', faction: 'evil' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={psychoSnap} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择击杀目标/ }));
  fireEvent.click(screen.getByRole('button', { name: '发动精神病患者击杀' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'psychopath', text: s2 }));

  cleanup();
  send.mockClear();
  const minionSnap = {
    ...base,
    script: base.script ? { ...base.script, roles: [...base.script.roles, 'Damsel'] } : null,
    myRole: { roleId: 'Poisoner', faction: 'evil' as const },
  };
  render(<MyRolePanel room={playerRoom} snapshot={minionSnap} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择猜测的落难少女/ }));
  fireEvent.click(screen.getByRole('button', { name: '公开猜测落难少女' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'damselGuess', id: s2 }));
});

it('keeps Philosopher header and adds inline lead-in when using gained Artist private visit card', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const snapshot = {
    ...base,
    myRole: { roleId: 'Philosopher', faction: 'good' as const, abilityRoleIds: ['Artist'] },
  };
  const { container } = render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={send} begin={() => {}} now={0} />);
  expect(container.querySelector('.action-shell__ability-lead')?.textContent).toBe('你正在使用艺术家的能力，');
  fireEvent.change(screen.getByRole('textbox', { name: '提问内容' }), { target: { value: '1号是恶魔吗？' } });
  fireEvent.click(screen.getByRole('button', { name: '向说书人提问' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'privateVisit', key: 'artist', text: '1号是恶魔吗？' }));
});
