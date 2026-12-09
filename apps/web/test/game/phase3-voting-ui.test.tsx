// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { hostSnapshot, playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };
const stRoom = { ...fixtureRoom, viewer: 'storyteller' as const };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
  expect(screen.getByText(/街头风琴手盲投生效中/)).toBeTruthy();
  expect(screen.getByLabelText('本轮票数').textContent).toBe('盲投隐藏');
  expect(screen.getByLabelText('当前处决候选').textContent).toContain('盲投阶段隐藏候选');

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
  expect(screen.getByText(/魔像：整局仅可发起一次提名/)).toBeTruthy();

  const after = {
    ...before,
    dayPolicy: { allowWhileDead: false, consumeDeadVote: true, maxNominationsPerDay: 0, maxVotesPerNomination: 1 },
    nominationCandidates: [],
  };
  rerender(<VotingPanel room={playerRoom} snapshot={after} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByText(/魔像每局限提名一次/)).toBeTruthy();
  expect(within(screen.getByLabelText('提名投票进程')).getByRole('button', { name: '发起提名' })).toHaveProperty('disabled', true);
});
