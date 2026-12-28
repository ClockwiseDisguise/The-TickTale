// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { hostSnapshot, playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };
const stRoom = { ...fixtureRoom, viewer: 'storyteller' as const };

beforeEach(mockResizeObserver);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('说书人是服务端授权的独立提名目标，候选与记录不显示零号玩家', () => {
  const send = vi.fn(() => true);
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations', selfSeatId: 's1', nominationCandidates: ['s1','s2'] });
  const props = { room: playerRoom, send, begin() {}, now: 0 };
  const view = render(<VotingPanel {...props} snapshot={snapshot} />);
  expect(screen.queryByRole('button', { name: '说书人' })).toBeNull();
  view.rerender(<VotingPanel {...props} snapshot={{ ...snapshot, nominationCandidates: ['s1','s2','0'] }} />);
  fireEvent.click(screen.getByRole('button', { name: '说书人' }));
  fireEvent.click(screen.getByRole('button', { name: '提名说书人' }));
  expect(send).toHaveBeenCalledWith({ type: 'nominate', id: '0' });
  view.rerender(<VotingPanel {...props} snapshot={{ ...snapshot, candidateId: '0', nominated: ['0'], nominators: ['s1'],
    nominationCandidates: [], voteResults: [{ actorId:'s1', targetId: '0', votes: 3, result: 'passed' }] }} />);
  expect(screen.getByLabelText('当前处决候选').textContent).toContain('待处决 · 说书人');
  expect(screen.getByLabelText('投票记录列表').textContent).toContain('说书人');
  expect(view.container.textContent).not.toMatch(/0\s*号|undefined/);
});

it('hides vote counts and other seats hands during Organ Grinder blind voting for players, while storyteller sees real counts', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'vote', round: 1 });
  const s1 = base.seats[0]!.id;
  const s2 = base.seats[1]!.id;
  const blindPlayer = {
    ...base,
    selfSeatId: s1,
    tallyConcealed: true as const,
    nomination: {
      actorId: s1, targetId: s2, order: [s1, s2], cursor: 1, visibility: 'blind' as const,
      votes: { [s1]: true, [s2]: true },
      hands: { [s1]: { raised: true, useDeadVote: false }, [s2]: { raised: true, useDeadVote: false } },
    },
    voteResults: [{ actorId: s1, targetId: s2, tallyConcealed: true as const }],
  };

  render(<VotingPanel room={playerRoom} snapshot={blindPlayer} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getAllByText(/盲投/)).toHaveLength(1);
  expect(screen.queryByLabelText('本轮票数')).toBeNull();
  expect(screen.queryByLabelText('当前处决候选')).toBeNull();
  expect(screen.queryByLabelText('投票记录列表')).toBeNull();

  cleanup();
  const { container } = render(
    <SeatRing snapshot={blindPlayer} selection={null} now={0} onSeat={() => {}} onManage={() => {}} onChoose={() => {}} />,
  );
  // Only own seat (s1) shows vote mark; s2 is concealed during blind vote.
  expect(container.querySelectorAll('.seat-vote').length).toBe(1);

  cleanup();
  const stBase = hostSnapshot({ phase: 'day', dayStage: 'vote', round: 1 });
  const stBlind = {
    ...stBase,
    tallyConcealed: true as const,
    nomination: {
      actorId: stBase.seats[0]!.id, targetId: stBase.seats[1]!.id,
      order: [stBase.seats[0]!.id, stBase.seats[1]!.id], cursor: 2, visibility: 'blind' as const,
      votes: { [stBase.seats[0]!.id]: true, [stBase.seats[1]!.id]: true },
    },
  };
  render(<VotingPanel room={stRoom} snapshot={stBlind} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByLabelText('本轮票数').textContent).toBe('2 票');
});

it('allows the Butler to vote blind without implying that the master raised a hand', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'vote', selfSeatId: 's1',
    butlerVote: { master: 's2', unlocked: true }, tallyConcealed: true,
    nomination: { actorId: 's1', targetId: 's3', order: ['s1','s2'], cursor: 0, visibility: 'blind', votes: {} } });
  render(<VotingPanel room={playerRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />);
  expect(screen.queryByText(/主人/)).toBeNull();
  expect(screen.getByRole('button', {name:'举手'})).toHaveProperty('disabled', false);
});

it('confirms only a sealed hand for the Butler and distinguishes later open hands from a concealed tally', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'vote', selfSeatId: 's1',
    butlerVote: { master: 's2', unlocked: true }, tallyConcealed: true,
    nomination: { actorId: 's1', targetId: 's3', order: ['s1','s2'], cursor: 1, visibility: 'blind', votes: {s1: true} } });
  const props = {room: playerRoom, send: () => true, begin() {}, now: 0};
  const view = render(<VotingPanel {...props} snapshot={snapshot} />);
  expect(screen.getByText('已记录你的举手。')).toBeTruthy();
  expect(screen.queryByText(/主人|已投出/)).toBeNull();
  view.rerender(<VotingPanel {...props} snapshot={{...snapshot, nomination: {...snapshot.nomination!, visibility: 'public'}}} />);
  expect(screen.queryByText(/盲投/)).toBeNull();
  expect(screen.queryByLabelText('本轮票数')).toBeNull();
});

it('counts remaining Banshee nominations even after death without offering a regular ballot', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'nominations', selfSeatId: 's1', nominators: ['s1'], nominated: ['s2'],
    dayPolicy: { allowWhileDead: true, consumeDeadVote: false, maxNominationsPerDay: 2, maxVotesPerNomination: 2 } });
  base.seats[0]!.alive = false;
  const props = {room:playerRoom,send:()=>true,begin(){},now:0};
  const view = render(<VotingPanel {...props} snapshot={base} />);
  expect(screen.getByText('今天还可提名 1 次，每轮最多投 2 票。')).toBeTruthy();
  expect(screen.getByRole('button',{name:'你想提名谁？'})).toHaveProperty('disabled',false);
  expect(screen.queryByRole('button',{name:'投 2 票'})).toBeNull();
  view.rerender(<VotingPanel {...props} snapshot={{...base, nominators:['s1','s1'], nominated:['s2','s3']}} />);
  expect(screen.getByText(/今天的提名机会已用完/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'发起提名'})).toBeNull();
});

it('supports Banshee 0/1/2 double voting while dead without consuming dead vote and shows public Banshee/Vizier icons', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'vote', round: 2 });
  const s1 = base.seats[0]!.id;
  const s2 = base.seats[1]!.id;
  const seats = base.seats.map((seat, idx) =>
    idx === 0 ? { ...seat, alive: false, deadVoteUsed: true, publicRole: 'Banshee' }
      : idx === 1 ? { ...seat, publicRole: 'Vizier' } : seat,
  );
  const snapshot = {
    ...base,
    seats,
    selfSeatId: s1,
    myRole: { roleId: 'Banshee', faction: 'good' as const },
    dayPolicy: { allowWhileDead: true, consumeDeadVote: false, maxNominationsPerDay: 2, maxVotesPerNomination: 2 },
    nomination: {
      actorId: s2, targetId: seats[2]!.id, order: [s1, s2], cursor: 0,
      votes: {},
      hands: { [s1]: { raised: false, votes: 0, useDeadVote: false } },
    },
  };

  render(<VotingPanel room={playerRoom} snapshot={snapshot} send={send} begin={() => {}} now={0} />);
  const twoVotesBtn = screen.getByRole('button', { name: '投 2 票' }) as HTMLButtonElement;
  expect(twoVotesBtn.disabled).toBe(false);
  fireEvent.click(twoVotesBtn);
  expect(send).toHaveBeenCalledWith({ type: 'vote', value: 2, yes: true, useDeadVote: false });

  cleanup();
  render(<SeatRing snapshot={snapshot} selection={null} now={0} onSeat={() => {}} onManage={() => {}} onChoose={() => {}} />);
  expect(screen.getByRole('button', { name: /报丧女妖/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /维齐尔/ })).toBeTruthy();
});

it('displays Golem single-nomination guidance before and after using nomination', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'nominations', round: 1 });
  const s1 = base.seats[0]!.id;
  const before = {
    ...base,
    selfSeatId: s1,
    myRole: { roleId: 'Golem', faction: 'good' as const },
    dayPolicy: { allowWhileDead: false, consumeDeadVote: true, maxNominationsPerDay: 1, maxVotesPerNomination: 1 },
  };
  const { rerender } = render(<VotingPanel room={playerRoom} snapshot={before} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByText(/你整局只能提名一次.*不是恶魔.*立即死亡/)).toBeTruthy();

  const after = {
    ...before,
    dayPolicy: { allowWhileDead: false, consumeDeadVote: true, maxNominationsPerDay: 0, maxVotesPerNomination: 1 },
    nominationCandidates: [],
  };
  rerender(<VotingPanel room={playerRoom} snapshot={after} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByText(/你已经用过本局唯一的提名机会/)).toBeTruthy();
  expect(within(screen.getByLabelText('提名投票进程')).queryByRole('button', { name: '发起提名' })).toBeNull();
});
