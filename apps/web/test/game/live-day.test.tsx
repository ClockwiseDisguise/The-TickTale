// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { LiveProvider, useLive } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot, room, voteSnapshot } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(cleanup);

function Destination() {
  return <span data-testid="destination">{useLive()?.focusRequest?.tab}</span>;
}

function table(interrupt = false, nominations = false) {
  const snapshot = voteSnapshot({ manualProgression: true });
  snapshot.seats = snapshot.seats.slice(0, 3);
  snapshot.seats.forEach(seat => { seat.id = String(seat.number); });
  snapshot.nomination = { ...snapshot.nomination!, actorId: '1', targetId: '2', order: ['3', '1', '2'] };
  snapshot.seats[2]!.alive = false;
  snapshot.script!.roles.push('Slayer');
  const game: GameDto = {
    id: 'game', phase: 'day', dayNumber: 1, dayStage: 'vote', lifecycle: 'running', busy: true,
    manualProgression: true, players: [], actions: [], journalHead: 0, journalEpoch: 'epoch', decisions: [],
    nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
    voting: { id: 'round', order: [3, 1, 2], cursor: 0, nominator: 1, nominee: 2, threshold: 2, deadline: 1, ballots: [] },
  };
  const state: SimulationState = {
    id: 'live', hostId: 'host', mode: 'live-storytelling', clockNow: 1, actors: [], tasks: [],
    snapshot: { ...networkSnapshot(), game },
    liveDay: [1, 2, 3].map(seat => ({ self: { seat, role: 'empath', alignment: 'good' },
      butlerVote: seat === 2 ? { master: 1, unlocked: false } : undefined })),
  };
  if (nominations) {
    game.dayStage = snapshot.dayStage = 'nominations';
    game.voting = null;
    snapshot.nomination = undefined;
    state.liveDay![0]!.self.nominationCandidates = [3];
    state.liveDay![1]!.self.dayAbilities = [{ role: 'artist', epoch: 'a1', remaining: 1 }];
  }
  const commands: SimulationOperation[] = [];
  const session = new SimulationSession(state, async (_, operation) => {
    const vote = game.voting!;
    if (operation.type === 'finishVote') {
      vote.cursor = interrupt && vote.cursor === 0 ? 1 : vote.order.length;
      if (interrupt && vote.cursor === 1) game.pendingDeclaration = { actor: 1, ability: 'slayer', target: 2, intentId: 'claim' };
    }
    if (operation.type === 'act' && operation.request.type === 'vote.set') {
      const { raised, votes } = operation.request.payload;
      vote.ballots = [...vote.ballots.filter(ballot => ballot.seat !== operation.seat), { seat: operation.seat, raised: !!raised, votes }];
    }
    if (operation.type === 'snapshot') game.pendingDeclaration = undefined;
    else commands.push(operation);
    return { state: structuredClone(state) };
  });
  let selection: Parameters<BeginSelection>[0];
  function Table() {
    const { state } = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return <LiveProvider session={session} state={state}>
      <Destination />
      <VotingPanel snapshot={snapshot} room={room} begin={request => { selection = request; }} send={() => false} now={1} />
    </LiveProvider>;
  }
  render(<Table />);
  return { session, commands, eligible: () => selection.eligible, select: (id: string) => act(() => selection.complete([id])) };
}

it('uses each seat’s nomination candidates and authorized private visit while staying in the storyteller view', async () => {
  const { commands, select, eligible } = table(false, true);
  const choices = within(screen.getByRole('group', { name: '选择提名双方' }));
  const first = choices.getByRole('button', { name: /1号 玩家1/ });
  const third = choices.getByRole('button', { name: /3号 玩家3/ });
  expect(third).toHaveProperty('disabled', true);
  fireEvent.click(first);
  expect(first).toHaveProperty('disabled', true);
  fireEvent.click(third);
  expect(screen.getByLabelText('谁发起提名？').textContent).toContain('玩家1');
  expect(screen.getByLabelText('提名谁？').textContent).toContain('玩家3');
  fireEvent.click(screen.getByLabelText('谁发起提名？'));
  expect(first).toHaveProperty('disabled', false);
  fireEvent.click(first);
  fireEvent.click(screen.getByText('确认提名'));
  await waitFor(() => expect((screen.getByRole('button', { name: '私访' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '私访' }));
  expect(eligible()).toEqual(['2']);
  select('2');
  expect(screen.queryByText('记录声明')).toBeNull();
  fireEvent.change(screen.getByLabelText('提问内容'), { target: { value: '恶魔是 3 号吗？' } });
  fireEvent.click(screen.getByText('记录私访'));
  await waitFor(() => expect(commands).toMatchObject([
    { seat: 1, request: { payload: { command: { type: 'nominate', nominee: 3 } } } },
    { seat: 2, request: { payload: { command: { type: 'privateVisit', request: { type: 'artist', question: '恶魔是 3 号吗？' } } } } },
  ]));
});

it('keeps real hand transitions, discards a correction, and resumes at the first unsealed seat after a ruling', async () => {
  const { commands, session } = table(true);
  const rows = within(screen.getByRole('group', { name: '按座号记录举手' })).getAllByRole('button');
  expect(rows.map(row => row.title)).toEqual(['1号 玩家1', '2号 玩家2', '3号 玩家3']);
  const master = screen.getByRole('button', { name: /1号 玩家1/ });
  const butler = screen.getByRole('button', { name: /2号 玩家2/ }) as HTMLButtonElement;
  expect(butler.disabled).toBe(true);
  fireEvent.click(master);
  fireEvent.click(screen.getByRole('button', { name: '撤销误录' }));
  expect(butler.disabled).toBe(true);
  fireEvent.click(master);
  fireEvent.click(master);
  fireEvent.click(butler);
  expect(commands).toHaveLength(0);
  fireEvent.click(screen.getByText('完成计票'));
  await waitFor(() => expect(screen.getByTestId('destination').textContent).toBe('decisions'));
  expect(commands).toMatchObject([{ type: 'finishVote', voteId: 'round', expectedCursor: 0, changes: [
    { seat: 1, votes: 1 }, { seat: 1, votes: 0 }, { seat: 2, votes: 1 },
  ] }]);
  await act(() => session.refresh());
  expect(screen.getByTestId('destination').textContent).toBe('vote');
  expect(screen.getByRole('button', { name: /3号 玩家3/ })).toHaveProperty('disabled', true);
  expect(master).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByText('完成计票'));
  await waitFor(() => expect(commands.slice(1)).toMatchObject([{ type: 'finishVote', expectedCursor: 1, changes: [] }]));
});

it('obtains death consent and sends the hand before a bluff without sealing another seat', async () => {
  const { commands, select } = table();
  const dead = screen.getByRole('button', { name: /3号 玩家3/ });
  fireEvent.click(dead);
  fireEvent.click(screen.getByText('否'));
  expect(screen.getByLabelText('暂记票数').textContent).toBe('0 票');
  fireEvent.click(dead);
  fireEvent.click(screen.getByText('是'));
  fireEvent.click(screen.getByRole('button', { name: '插入声明' }));
  select('1');
  fireEvent.click(screen.getByRole('radio', { name: /2号/ }));
  fireEvent.click(screen.getByText('记录声明'));
  await waitFor(() => expect(commands).toMatchObject([
    { seat: 3, request: { type: 'vote.set', payload: { votes: 1, useDeadVote: true } } },
    { seat: 1, request: { type: 'game.command', payload: { command: { type: 'publicClaim', claim: { type: 'slayer', target: 2 } } } } },
  ]));
});
