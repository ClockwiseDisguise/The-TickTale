// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GameActionDto, GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';
import type { MaskedActionKind } from '../../src/features/game/amnesiac/MaskedAction';
import { DayAbilityCard, ownDayAbilityKinds } from '../../src/features/game/day/DayAbilityCard';
import { dayCommand } from '../../src/features/game/day/dayCommand';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { hostSnapshot, networkSnapshot, playerSnapshot, room, setup } from '../fixtures/snapshots';

afterEach(cleanup);

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const submit = () => fireEvent.click(button('确认发动'));

function actor(kind: MaskedActionKind, remaining = 1) {
  const snapshot = playerSnapshot({ phase: 'day', myRole: { roleId: 'Amnesiac', faction: 'good' },
    script: { ...setup.script, roles: ['Amnesiac', 'Nodashii', 'Chef'] },
    dayAbilities: [{ role: 'amnesiac', epoch: 'own', remaining: 1 }, { role: kind, epoch: 'active', remaining }],
  });
  snapshot.seats[1]!.alive = false;
  return snapshot;
}

function form(kind: MaskedActionKind, snapshot = actor(kind)) {
  const sent: GameActionDto[] = [];
  const send = (command: Command) => {
    if (command.type !== 'privateVisit' && command.type !== 'customClaim') throw new Error('unexpected command');
    sent.push(dayCommand(command, id => id));
    return true;
  };
  const begin = vi.fn<BeginSelection>(request => request.complete([request.kind === 'roles' ? 'Nodashii'
    : request.eligible.includes('s2') ? 's2' : 's3']));
  const card = (snapshot: RoomSnapshot) => <DayAbilityCard kind={kind} snapshot={snapshot} begin={begin} send={send} />;
  const view = render(card(snapshot));
  expect(screen.getByRole('heading', { name: '发动能力' })).toBeTruthy();
  expect(view.container.textContent).not.toMatch(/艺术家|渔夫|醉酒|击杀|造谣|杂耍|猜测|指认|爪牙|恶魔|教派|哥布林/);
  return { sent, begin, update: (patch: Partial<RoomSnapshot>) => view.rerender(card({ ...snapshot, ...patch })) };
}

it('能力猜测和私下行动各自计次，失败重试复用请求编号，能力更新后清空旧草稿', () => {
  const snapshot = actor('privateQuestion');
  expect(ownDayAbilityKinds(snapshot)).toEqual(['Amnesiac', 'privateQuestion']);
  const { sent, update } = form('privateQuestion', snapshot);
  expect(button('确认发动').disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  有人选择过我吗？  ' } });
  submit();
  expect(sent).toEqual([{ type: 'privateVisit', intentId: expect.any(String), request: { type: 'privateQuestion', question: '有人选择过我吗？' } }]);
  update({ network: { ...snapshot.network, commandFailure: 1 } });
  submit();
  expect(sent[1]).toEqual(sent[0]);
  update({ dayAbilities: [{ role: 'privateQuestion', remaining: 1, epoch: 'renewed' }] });
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
  expect(ownDayAbilityKinds({ ...snapshot, dayAbilities: [snapshot.dayAbilities![0]!] })).toEqual(['Amnesiac']);
});

it.each(['privateTarget', 'publicEarlyTarget', 'publicTarget', 'publicAfterDeath'] as const)('%s 只提交座位号并限制死亡后的选择', kind => {
  const snapshot = actor(kind);
  const afterDeath = kind === 'publicAfterDeath';
  if (afterDeath) {
    expect(ownDayAbilityKinds(snapshot)).not.toContain(kind);
    snapshot.seats[0]!.alive = false;
  }
  const { sent, begin } = form(kind, snapshot);
  fireEvent.click(button(afterDeath ? '选择一名存活玩家' : '选择一名玩家'));
  expect(begin.mock.calls[0]![0].eligible.includes('s2')).toBe(!afterDeath);
  submit();
  expect(sent[0]).toMatchObject(kind === 'privateTarget'
    ? { type: 'privateVisit', request: { type: kind, question: '2' } }
    : { type: 'publicClaim', claim: { type: 'custom', tag: kind, text: afterDeath ? '3' : '2' } });
});

it('被提名者的公开发动只在本人辩论时出现', () => {
  const snapshot = actor('publicNominee');
  snapshot.dayStage = 'debate';
  snapshot.nomination = { actorId: 's3', targetId: 's2', order: [], cursor: 0, votes: {} };
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  snapshot.nomination.targetId = 's1';
  expect(ownDayAbilityKinds(snapshot)).toEqual(['publicNominee']);
  const { sent } = form('publicNominee', snapshot);
  submit();
  expect(sent[0]).toMatchObject({ claim: { type: 'custom', tag: 'publicNominee', text: '发动能力' } });
});

it.each([['publicConfirm', '发动能力'], ['publicStatement', '今天有两人选择过我。'], ['publicRole', 'no-dashii']] as const)(
  '%s 保留公开输入和剧本角色的后端标识', (kind, text) => {
    const { sent, begin } = form(kind);
    if (kind === 'publicStatement') fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
    if (kind === 'publicRole') {
      fireEvent.click(button('选择角色'));
      expect(begin.mock.calls[0]![0].eligible).toEqual(['Amnesiac', 'Nodashii', 'Chef']);
    }
    submit();
    expect(sent[0]).toMatchObject({ type: 'publicClaim', claim: { type: 'custom', tag: kind, text } });
  });

it('多组玩家与角色必须完整，按剩余次数限制并保留重复组合', () => {
  const { sent } = form('publicPairs', actor('publicPairs', 2));
  fireEvent.click(button('选择玩家'));
  expect(button('确认发动').disabled).toBe(true);
  fireEvent.click(button('选择角色'));
  expect(button('确认发动').disabled).toBe(false);
  fireEvent.click(button('第 2 组玩家'));
  fireEvent.click(button('第 2 组角色'));
  expect(screen.queryByRole('button', { name: '第 3 组玩家' })).toBeNull();
  submit();
  expect(sent[0]).toMatchObject({ claim: { tag: 'publicPairs', text: JSON.stringify([
    { target: 2, role: 'no-dashii' }, { target: 2, role: 'no-dashii' },
  ]) } });
});

it('两组玩家只使用序号，同一座位换组后只保留最后一组', () => {
  const { sent } = form('publicTeams');
  const pick = (group: string, seat: RegExp) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name: seat }));
  expect(button('确认发动').disabled).toBe(true);
  pick('第一组', /2号/);
  expect(button('确认发动').disabled).toBe(false);
  pick('第二组', /2号/);
  pick('第一组', /3号/);
  submit();
  expect(sent[0]).toMatchObject({ claim: { tag: 'publicTeams', text: '[[3],[2]]' } });
});

it('现场说书按独立入口代录私下行动，不附加问题或隐藏角色', async () => {
  const game: GameDto = {
    id: 'game', phase: 'day', dayNumber: 1, dayStage: 'chat', lifecycle: 'running', busy: false,
    manualProgression: true, players: [], actions: [], journalHead: 0, journalEpoch: 'epoch', decisions: [],
    nominations: [], pendingExecution: null, executionResolved: false, verdict: null, voting: null,
  };
  const state: SimulationState = {
    id: 'live', hostId: 'host', mode: 'live-storytelling', clockNow: 0, actors: [], tasks: [], snapshot: { ...networkSnapshot(), game },
    liveDay: [{ self: { seat: 1, role: 'amnesiac', alignment: 'good', dayAbilities: actor('privateRequest').dayAbilities } }],
  };
  const commands: SimulationOperation[] = [];
  const session = new SimulationSession(state, async (_, operation) => { commands.push(operation); return { state }; });
  render(<LiveProvider session={session} state={state}>
    <DecisionsPanel snapshot={hostSnapshot({ phase: 'day' })} room={room} begin={vi.fn()} send={vi.fn()} now={0} confirm={vi.fn()} />
  </LiveProvider>);
  fireEvent.click(screen.getByRole('tab', { name: '1号 发动能力' }));
  fireEvent.click(button('记录行动'));
  await waitFor(() => expect(commands).toMatchObject([{ seat: 1, request: { payload: { command: {
    type: 'privateVisit', request: { type: 'privateRequest' },
  } } } }]));
  expect(JSON.stringify(commands)).not.toMatch(/question|savant|fisherman/);
});
