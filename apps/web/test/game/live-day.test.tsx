// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { LiveDeclarationDialog } from '../../src/features/game/day/LiveInitiative';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { mockResizeObserver } from '../fixtures/browser';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { LiveProvider, useLive } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot, pairAction, room, voteSnapshot } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
beforeEach(mockResizeObserver);
afterEach(cleanup);

function Destination() {
  return <span data-testid="destination">{useLive()?.focusRequest?.tab}</span>;
}

function table(interrupt = false, nominations = false, decisions = false, group?: NonNullable<ReturnType<typeof pairAction>['decision']>, owners = [1, 2, 3]) {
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
    liveDay: [1, 2, 3].map(seat => ({ self: { seat, role: seat === 1 ? 'slayer' : 'empath', alignment: 'good' },
      butlerVote: seat === 2 ? { master: 1, unlocked: false } : undefined })),
  };
  if (nominations) {
    game.dayStage = snapshot.dayStage = 'nominations';
    game.voting = null;
    snapshot.nomination = undefined;
    state.liveDay![0]!.self.nominationCandidates = [3];
    state.liveDay![1]!.self.dayAbilities = [{ role: 'artist', epoch: 'a1', remaining: 1 }];
    if (decisions) {
      snapshot.script!.roles = ['Geling', 'Artist', 'Slayer', 'Philosopher', 'Xizi', 'Legion'];
      Object.assign(state.liveDay![0]!.self, { role: 'philosopher', dayAbilities: [{ role: 'geling', epoch: 'show', remaining: 1 }] });
      Object.assign(state.liveDay![2]!.self, { role: 'legion', dayAbilities: [{ role: 'xiziDeath', epoch: 'today', remaining: 1 }] });
    }
  }
  if (group) {
    game.decisions = owners.map(ownerSeat => ({ ...group, id: 'answer-' + ownerSeat, ownerSeat }));
  }
  const commands: SimulationOperation[] = [];
  const session: SimulationSession = new SimulationSession(state, async (_, operation) => {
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
    if (operation.type === 'undo') return { state: { ...state, liveUndo: [],
      liveSave: { ...session.getSnapshot().state.liveSave!, version: operation.expectedVersion + 1 } } };
    return { state: structuredClone(state) };
  });
  let selection: Parameters<BeginSelection>[0];
  function Table() {
    const { state } = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return <LiveProvider session={session} state={state}>
      <Destination />
      <LiveDeclarationDialog snapshot={snapshot} now={1} send={() => false} begin={request => { selection = request; }} onContinue={() => {}} />
      {group ? <ActionCard host snapshot={snapshot} action={{ ...pairAction(), roleId: 'Geling', actorId: '2',
          decision: game.decisions[0] }} begin={request => { selection = request; }} send={() => false} now={1} /> : decisions
        ? <DecisionsPanel snapshot={snapshot} room={room} begin={request => { selection = request; }} send={() => false} now={1} confirm={() => {}} />
        : <VotingPanel snapshot={snapshot} room={room} begin={request => { selection = request; }} send={() => false} now={1} />}
    </LiveProvider>;
  }
  render(<Table />);
  return { session, commands, eligible: () => selection.eligible, select: (id: string) => act(() => selection.complete([id])) };
}

it('预览白天回退不丢失暂记票数，确认后清掉草稿且只提交选中的历史步骤', async () => {
  const { session, commands } = table();
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  await act(async () => {
    await session.runLiveSave(async () => ({ state: { ...session.getSnapshot().state,
      liveSave: { id: 'save', name: '本局', version: 9, phase: '第 1 天', finished: false, scriptName: null,
        createdAt: 1, updatedAt: 10, seatCount: 5 },
      liveUndo: [{ step: 3, phase: '第 1 天', label: '1 号 提名 2 号' }, { step: 5, phase: '第 1 天', label: '开始投票' }],
    } }));
  });
  fireEvent.click(button(/1号 玩家1/));
  fireEvent.click(button('回退'));
  expect(screen.getByRole('dialog').textContent).toContain('未提交的 1 次举手变更');
  fireEvent.click(button('取消'));
  expect(screen.getByLabelText('暂记票数').textContent).toBe('1 票');
  fireEvent.click(button('回退'));
  fireEvent.click(button('选择其他步骤'));
  fireEvent.click(button(/1 号 提名 2 号/));
  expect(screen.getByRole('dialog').textContent).toContain('开始投票');
  expect(commands).toEqual([]);
  fireEvent.click(button('撤销这 2 步'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(commands).toEqual([{ type: 'undo', step: 3, expectedVersion: 9 }]);
  expect(screen.getByLabelText('暂记票数').textContent).toBe('0 票');
});

it('线下按座位常驻展示已获能力，发起演出无需再选声明人，伪装和可选工具不计为事件', async () => {
  const { commands } = table(false, true, true);
  expect(screen.queryByRole('tab', { name: /猎手/ })).toBeNull();
  expect(screen.queryByText(/项事件/)).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /歌伶/ }));
  expect(screen.getByRole('tabpanel').textContent).toContain('1号 玩家1');
  fireEvent.click(screen.getByRole('button', { name: '记录演出' }));
  await waitFor(() => expect(commands).toMatchObject([{ seat: 1, request: { payload: { command: {
    type: 'publicClaim', claim: { type: 'custom', tag: 'geling' },
  } } } }]));
});

it('戏子相克允许已获准的公开死亡席位直接从行动卡记录，工具栏没有独立私访入口', async () => {
  const { commands } = table(false, true, true);
  expect(screen.queryByRole('button', { name: '私访' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: /戏子/ }));
  fireEvent.click(screen.getByRole('button', { name: '记录私访' }));
  await waitFor(() => expect(commands).toMatchObject([{ seat: 3, request: { payload: {
    command: { type: 'privateVisit', request: { type: 'xiziDeath' } },
  } } }]));
});

it('按提名人的合法候选代录提名，投票页不提供私访入口', async () => {
  const { commands } = table(false, true);
  expect(screen.queryByRole('button', { name: '私访' })).toBeNull();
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
  await waitFor(() => expect(commands).toMatchObject([
    { seat: 1, request: { payload: { command: { type: 'nominate', nominee: 3 } } } },
  ]));
});

it('剧本只剩猎手声明时，可用自身射击卡的猎手不能再从假跳入口射击', () => {
  const { eligible } = table(false, true);
  fireEvent.click(screen.getByRole('button', { name: '假跳声明' }));
  expect(eligible()).toEqual(['2', '3']);
});

it('哲学家已有歌伶行动卡，仍可假跳猎手并直接记录', async () => {
  const { commands, eligible, select } = table(false, true, true);
  fireEvent.click(screen.getByRole('button', { name: '假跳声明' }));
  expect(eligible()).toContain('1');
  select('1');
  const modal = within(screen.getByRole('dialog', { name: /公开声明/ }));
  expect(modal.queryByText('歌伶')).toBeNull();
  expect(modal.queryByText('裁定')).toBeNull();
  fireEvent.click(modal.getByRole('radio', { name: /2号/ }));
  fireEvent.click(modal.getByRole('button', { name: '记录声明' }));
  await waitFor(() => expect(commands).toMatchObject([{ seat: 1, recordBluff: true,
    request: { payload: { command: { type: 'publicClaim', claim: { type: 'slayer', target: 2 } } } } }]));
});

it('艺术家从对应的座位卡私访，公开声明弹窗不接受私访问题', async () => {
  const { commands, select } = table(false, true, true);
  fireEvent.click(screen.getByRole('button', { name: '假跳声明' }));
  select('2');
  const modal = screen.getByRole('dialog', { name: /公开声明/ });
  expect(within(modal).queryByRole('tab', { name: /艺术家/ })).toBeNull();
  expect(within(modal).queryByRole('textbox', { name: '提问内容' })).toBeNull();
  fireEvent.click(within(modal).getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('tab', { name: /2号 艺术家/ }));
  fireEvent.change(screen.getByLabelText('提问内容'), { target: { value: '恶魔是 3 号吗？' } });
  fireEvent.click(screen.getByRole('button', { name: '记录私访' }));
  await waitFor(() => expect(commands).toMatchObject([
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

it('投票插入声明保留猎手本人的射击，先记录死票且不推进封票', async () => {
  const { commands, eligible, select } = table();
  const dead = screen.getByRole('button', { name: /3号 玩家3/ });
  fireEvent.click(dead);
  fireEvent.click(screen.getByText('否'));
  expect(screen.getByLabelText('暂记票数').textContent).toBe('0 票');
  fireEvent.click(dead);
  fireEvent.click(screen.getByText('是'));
  fireEvent.click(screen.getByRole('button', { name: '插入声明' }));
  expect(eligible()).toContain('1');
  select('1');
  fireEvent.click(screen.getByRole('radio', { name: /2号/ }));
  fireEvent.click(screen.getByText('记录声明'));
  await waitFor(() => expect(commands).toMatchObject([
    { seat: 3, request: { type: 'vote.set', payload: { votes: 1, useDeadVote: true } } },
    { seat: 1, request: { type: 'game.command', payload: { command: { type: 'publicClaim', claim: { type: 'slayer', target: 2 } } } } },
  ]));
  expect(commands[1]).not.toHaveProperty('recordBluff');
});

it.each([['attend', 'skipShow', '报名'], ['join', 'decline', '加入']])('公开群答 %s 可直接点人，并保留未答和拒绝的区别', async (yes, no, verb) => {
  const { commands } = table(false, true, false, {
    id: 'g', kind: 'choose', type: 'chooseOption', prompt: '是否参加？', canAnswer: true,
    options: [{ id: yes, label: '是' }, { id: no, label: '否' }], candidates: [], min: 0, max: 0, roles: [], pairs: [], allowNone: false,
    group: { id: 'show', mode: 'parallel', visibility: 'public', startedAt: 1 },
  });
  expect(screen.queryByLabelText('记录哪一方')).toBeNull();
  const options = within(screen.getByRole('group', { name: '选择' + verb + '玩家' }));
  fireEvent.click(options.getByRole('button', { name: /3号.*已死亡/ }));
  fireEvent.click(screen.getByRole('button', { name: '标记未答' }));
  fireEvent.click(options.getByRole('button', { name: /1号/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认' + verb + '（1人）' }));
  await waitFor(() => expect(commands).toMatchObject([{ type: 'group', answers: [
    { decisionId: 'answer-1', answer: null }, { decisionId: 'answer-2', answer: no }, { decisionId: 'answer-3', answer: yes },
  ] }]));
});

it('猜拳时说书人先锁定自己的出拳才能记录另一方', async () => {
  const { commands } = table(false, true, false, {
    id: 'duel', kind: 'choose', type: 'chooseOption', prompt: '同时出拳', canAnswer: true,
    options: [{ id: 'rock', label: '石头' }, { id: 'scissors', label: '剪刀' }, { id: 'paper', label: '布' }],
    candidates: [], min: 0, max: 0, roles: [], pairs: [], allowNone: false,
    group: { id: 'duel', mode: 'parallel', visibility: 'sealed', startedAt: 1 },
  }, [2, 0]);
  const lock = screen.getByRole('button', { name: '锁定说书人出拳' });
  expect(lock).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: '石头' }));
  fireEvent.click(lock);
  expect(commands).toHaveLength(0);
  expect(screen.queryByText('锁定说书人出拳')).toBeNull();
  expect(screen.getByRole('button', { name: '石头' }).getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: '布' }));
  fireEvent.click(screen.getByRole('button', { name: '确认猜拳结果' }));
  await waitFor(() => expect(commands).toMatchObject([{ type: 'group', answers: [
    { decisionId: 'answer-2', answer: 'paper' }, { decisionId: 'answer-0', answer: 'rock' },
  ] }]));
});

it('暴乱接力仅可选择本轮候选，超时保留给说书人代提名', async () => {
  const { commands } = table(false, true, false, {
    id: 'riot', kind: 'choose', type: 'choosePlayer', choiceContext: '暴乱提名', prompt: '请立即提名一名存活玩家。', canAnswer: true,
    candidates: [1, 2], min: 1, max: 1, roles: [], pairs: [], allowNone: false,
    group: { id: 'riot', mode: 'parallel', visibility: 'public', startedAt: 1 },
  }, [3]);
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '记录提名' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('radio', { name: /2号/ }));
  fireEvent.click(screen.getByRole('button', { name: '未及时提名' }));
  fireEvent.click(screen.getByRole('button', { name: '确认超时，交给说书人' }));
  await waitFor(() => expect(commands).toMatchObject([{ type: 'group', answers: [{ decisionId: 'answer-3', answer: null }] }]));
});

it('炸弹人倒数结束后按目标记录指向，改指只保留最后一个目标', async () => {
  const { commands } = table(false, true, false, {
    id: 'point', kind: 'choose', type: 'choosePlayer', choiceContext: '倒数指认', prompt: '指认', canAnswer: true,
    candidates: [1, 2], min: 1, max: 1, roles: [], pairs: [], allowNone: false,
    group: { id: 'point', mode: 'parallel', visibility: 'public', startedAt: 0, deadlineAt: 1, mutableUntilDeadline: true },
  });
  const choose = (number: number) => fireEvent.click(screen.getByRole('radio', { name: new RegExp(number + '号') }));
  const voter = () => screen.getByRole('button', { name: /3号 玩家3/ });
  choose(1);
  fireEvent.click(voter());
  choose(2);
  fireEvent.click(voter());
  expect(screen.getByRole('button', { name: /还有 2 人待记录/ })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: '其余玩家未指认' }));
  fireEvent.click(screen.getByRole('button', { name: '确认结果' }));
  await waitFor(() => expect(commands).toMatchObject([{ type: 'group', answers: [
    { decisionId: 'answer-1', answer: null }, { decisionId: 'answer-2', answer: null }, { decisionId: 'answer-3', answer: [2] },
  ] }]));
});
