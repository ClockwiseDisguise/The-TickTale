// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameInformation } from '@ticktale/core';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { PresentationButton } from '../../src/features/single-player/live-storytelling/PresentationButton';
import { ShowInformation } from '../../src/features/single-player/live-storytelling/ShowInformation';
import { PrivacyScreen, readPresentation, RecipientContent } from '../../src/features/single-player/live-storytelling/presentation';
import { SimulationSession } from '../../src/features/single-player/session';
import { mockResizeObserver } from '../fixtures/browser';
import { journalEntry } from '../fixtures/journal';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, networkSnapshot } from '../fixtures/snapshots';

afterEach(() => { cleanup(); localStorage.removeItem('ticktale.live.presentation'); vi.unstubAllGlobals(); });

function heldResult(message: GameInformation, displayRoleId?: string) {
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const card = { actionId: 'action', groupId: 'N1', phaseKey: 'N1', cardId: 'card', stepIndex: 0, revision: 1,
    family: 'result', viewer: 'player', actorSeat: 2, displayRoleId, stage: 'delivered', canSubmit: false, content: { type: 'information', message } };
  const [content] = readPresentation(2, { state, result: { seat: 2, actionCards: [card] } });
  return render(<RecipientContent content={content!} />).container;
}

it('递屏只展示旅行者实收的恶魔和私密提示，不补充其他邪恶成员', () => {
  const team = heldResult({ type: 'teamRecognition', groupRole: 'traveler', audience: 'minions',
    demons: [{ seat: 1 }], minions: [] });
  expect(team.textContent).toContain('恶魔');
  expect(team.textContent).not.toMatch(/爪牙|互认|旅行者|窃贼/);
  const notice = heldResult({ type: 'tableNotice', text: '公爵夫人的三名访客中有 2 名邪恶玩家。' });
  expect(notice.textContent).toContain('2 名邪恶玩家');
  expect(notice.textContent).not.toMatch(/错误|真实|说书人/);
});

it('长按结果说明人数与对数，零值也保留单位', () => {
  expect(heldResult({ type: 'evilNeighborCount', count: 0 }).textContent).toMatch(/存活.*邪恶.*0\s*名/);
  expect(heldResult({ type: 'evilNeighborPairs', count: 1 }).textContent).toMatch(/相邻.*邪恶.*1\s*对/);
});

it('伪装只说明本次送达的角色，双人线索说明两人与角色的关系', () => {
  expect(heldResult({ type: 'demonBluffs', bluffs: ['empath', 'slayer', 'saint'] }).textContent)
    .toMatch(/不在场.*伪装.*共情者.*猎手.*圣徒/);
  expect(heldResult({ type: 'twoPlayersOneRole', players: [{ seat: 8 }, { seat: 3 }], role: 'chef' }).textContent)
    .toMatch(/8号.*3号.*一人是.*厨师/);
});

it('贤者的两名对象与触发原因一起展示，选中与杀死分开', () => {
  const players = [{ seat: 10 }, { seat: 4 }] as const;
  const affected = heldResult({ type: 'demonKillerAmongTwo', players: [...players], trigger: 'selection' });
  expect(within(affected).getByRole('list').textContent).toMatch(/10号.*4号/);
  expect(affected.textContent).toContain('选中');
  expect(affected.textContent).not.toContain('杀死');
  expect(heldResult({ type: 'demonKillerAmongTwo', players: [...players] }).textContent).toContain('杀死');
});

it('不丢失艺术家的原问题和未知回答，博学者的两条信息独立保留原文', () => {
  const answer = heldResult({ type: 'artistAnswer', question: '明天会有人死吗？', answer: 'unknown' });
  expect(answer.textContent).toMatch(/明天会有人死吗？.*我不知道/);
  const statements = heldResult({ type: 'savantStatements', statements: ['有人醉酒。', '没有人中毒。'] });
  expect(within(statements).getByText('有人醉酒。')).toBeTruthy();
  expect(within(statements).getByText('没有人中毒。')).toBeTruthy();
});

it('现场展示失忆者线索及反馈时不补上能力来源', () => {
  expect(heldResult({ type: 'amnesiacClue', value: 0 }, 'empath').textContent).toBe('你得到的数字是「0」。');
  expect(heldResult({ type: 'amnesiacClue', value: false }, 'fortuneteller').textContent).toBe('你得到的回答是「否」。');
  const lines = heldResult({ type: 'amnesiacClue', lines: ['一条提示', '另一条提示'] }, 'savant');
  expect(lines.textContent).toMatch(/一条提示.*另一条提示/);
  expect(lines.textContent).not.toContain('博学者');
  const result = heldResult({ type: 'amnesiacFeedback', question: '我能保护别人', feedback: 'correct' }, 'monk');
  expect(result.textContent).toMatch(/我能保护别人.*完全正确.*你准确地猜出了自己的能力/);
  expect(result.textContent).not.toContain('僧侣');
});

it('炼金术士得知的是配方或能力，不能把它解释成爪牙在场', () => {
  const received = heldResult({ type: 'roleInPlay', role: 'witch' }, 'alchemist').textContent;
  expect(received).toMatch(/获得.*女巫.*能力/);
  expect(received).not.toContain('在场');
});

it('爪牙按座号升序展示，恶魔独立在后，多名候选和未展示均不当作确定身份', () => {
  const team = { type: 'teamRecognition', audience: 'minions', minions: [{ seat: 11 }, { seat: 3 }, { seat: 2 }] } as const;
  const show = (...ids: number[]) => heldResult({ ...team, minions: [...team.minions], demons: ids.map(seat => ({ seat })) }).textContent;
  expect(show(7)).toMatch(/爪牙.*2号.*3号.*11号.*恶魔玩家.*7号/);
  expect(show(7, 5)).toMatch(/恶魔候选.*5号.*7号/);
  expect(show()).toContain('未展示恶魔');
});

it('恶魔视角不显示恶魔名单，提线木偶标记跟随座号，军团只展示同组玩家', () => {
  const team = { type: 'teamRecognition' as const, audience: 'demon' as const, minions: [{ seat: 11 }, { seat: 3 }],
    marionetteSeats: [11], demons: [{ seat: 7 }, { seat: 2 }] };
  const demon = heldResult(team).textContent;
  expect(demon).toMatch(/爪牙.*3号.*11号.*提线木偶/);
  expect(demon).not.toMatch(/7号|2号|恶魔/);
  const legion = heldResult({ ...team, groupRole: 'legion' }).textContent;
  expect(legion).toMatch(/军团.*2号.*7号/);
  expect(legion).not.toMatch(/11号|3号|提线木偶|爪牙/);
});

it('锁定后只显示接收席，点击打开魔典，支持座位、相关日志、遮屏和授权撤回', () => {
  mockResizeObserver();
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [],
    liveLocked: true, liveGrantId: 'active', snapshot: networkSnapshot() };
  const result = { seat: 4, grimoire: { actorSeat: 4, id: 'active', state: 'viewing',
    players: ['washerwoman', 'soldier', 'mayor', 'spy', 'imp'].map((role, i) => ({
      seat: i + 1, role, alignment: i < 3 ? 'good' : 'evil', drunk: false, poisoned: i === 1,
      alive: true, deadVoteAvailable: true, perceivedRole: null,
    })),
    timeline: [journalEntry(1, { type: 'nomination.made', nominator: 2, nominee: 3 }, { phase: 'day', day: 1 })],
    records: [{ kind: 'pair', sourceSeat: 1, targets: [2, 3] }, { kind: 'bluffs', sourceSeat: 5, roles: ['chef'] }],
  } };
  const content = readPresentation(4, { state, result })[0]!;
  const view = (liveGrantId: string) => <PrivacyScreen content={content} state={{ ...state, liveGrantId }} hide={() => {}} onReturn={() => {}} />;
  const { rerender } = render(view('active'));
  const button = (name: string | RegExp) => screen.getByRole('button', { name });
  const open = () => fireEvent.click(button('查看魔典'));
  expect(screen.getByText(/请交给 4 号玩家/)).toBeTruthy();
  expect(screen.getByRole('dialog').textContent).not.toMatch(/洗衣妇|厨师|士兵/);
  open();
  expect(screen.queryByText(/按住/)).toBeNull();
  expect(screen.getByRole('tab', { name: '座位' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByLabelText('中毒')).toBeTruthy();
  fireEvent.click(button(/^2号，/));
  fireEvent.click(button('相关日志'));
  const page = () => within(screen.getByRole('tabpanel'));
  expect(page().getByText('中毒')).toBeTruthy();
  expect(screen.getByRole('tabpanel').textContent).toMatch(/2号.*提名了3号/);
  expect(page().queryByText('厨师')).toBeNull();
  fireEvent.click(button(/全部日志/));
  expect(page().getByText('厨师')).toBeTruthy();
  expect(screen.getByRole('tabpanel').textContent).toMatch(/3号/);
  fireEvent.click(button('遮屏'));
  expect(screen.queryByRole('tabpanel')).toBeNull();
  expect(screen.getByRole('dialog').textContent).not.toMatch(/洗衣妇|厨师|士兵/);
  fireEvent.click(button('继续查看'));
  expect(screen.getByRole('tabpanel')).toBeTruthy();
  rerender(view('other-grant'));
  expect(screen.getByRole('dialog').textContent).not.toMatch(/洗衣妇|厨师|士兵|中毒|查看魔典|提名了/);
  rerender(view('active'));
  expect(screen.queryByRole('tabpanel')).toBeNull();
  open();
  fireEvent.blur(window);
  expect(screen.queryByRole('tabpanel')).toBeNull();
});

it('玩家点查看完毕后先遮屏，只有说书人解锁后才能回到原卡', async () => {
  mockResizeObserver();
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [],
    livePinSet: true, snapshot: networkSnapshot() };
  const grant = { id: 'book', actorSeat: 3, state: 'viewing' as const };
  const session = new SimulationSession(state, async (_, operation) => {
    if (operation.type === 'reveal') return { state, result: { seat: 3, grimoire: { ...grant, players: [
      { seat: 3, role: 'spy', alignment: 'evil', alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true },
    ] } } };
    if (operation.type === 'lock') return { state: { ...state, liveLocked: true, liveGrantId: grant.id } };
    if (operation.type === 'unlock' && operation.pin === '1234') return { state };
    throw new Error('解锁码错误');
  });
  function App() {
    const current = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return <LiveProvider session={session} state={current.state}>
      <PresentationButton snapshot={hostSnapshot({ grimoire: grant })} />
    </LiveProvider>;
  }
  render(<App />);
  const show = () => screen.queryByRole('button', { name: '展示魔典' });
  fireEvent.click(show()!);
  fireEvent.click(await screen.findByRole('button', { name: '查看魔典' }));
  expect(screen.getByText('间谍')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看完毕' }));
  expect(screen.queryByText('间谍')).toBeNull();
  expect(screen.queryByText('继续查看')).toBeNull();
  expect(show()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回说书人' }));
  function unlock(value: string) {
    fireEvent.change(screen.getByLabelText('本局解锁码'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '解锁' }));
  }
  unlock('0000');
  expect(await screen.findByText('解锁码错误')).toBeTruthy();
  expect(show()).toBeNull();
  unlock('1234');
  expect(await screen.findByRole('button', { name: '展示魔典' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each(['按住给 1 号看', '按住展示身份'])('%s 阻止原生长按选词，松手、失焦或系统取消后立即遮屏', async name => {
  localStorage.setItem('ticktale.live.presentation', 'hold');
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const result = { seat: 1, identity: { role: 'washerwoman', alignment: 'good' } };
  const session = new SimulationSession(state, async () => ({ state, result }));
  render(<LiveProvider session={session} state={state}><ShowInformation seat={1} identity={name === '按住展示身份'} /></LiveProvider>);
  expect(screen.queryByRole('button', { name: /交由玩家/ })).toBeNull();
  const button = screen.getByRole('button', { name });
  button.setPointerCapture = () => {};
  const touch = { pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true };
  for (const release of [fireEvent.pointerUp, fireEvent.pointerCancel, () => fireEvent.blur(window)]) {
    expect(fireEvent.pointerDown(button, touch)).toBe(false);
    expect(fireEvent.touchStart(button)).toBe(false);
    await screen.findByText('洗衣妇');
    expect(fireEvent(button, new Event('selectstart', { bubbles: true, cancelable: true }))).toBe(false);
    expect(fireEvent.contextMenu(button)).toBe(false);
    expect(screen.getByText('洗衣妇')).toBeTruthy();
    release(button, touch);
    expect(screen.queryByText('洗衣妇')).toBeNull();
    expect(screen.getByText('已遮屏')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回主持' }));
  }
});

it('默认轻点展示，再点遮屏，随后交还说书人', async () => {
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const session = new SimulationSession(state, async () => ({state,result:{seat:1,identity:{role:'washerwoman',alignment:'good'}}}));
  render(<LiveProvider session={session} state={state}><ShowInformation seat={1} identity /></LiveProvider>);
  fireEvent.click(screen.getByRole('button',{name:'点击展示身份'}));
  const role=await screen.findByText('洗衣妇');
  fireEvent.pointerUp(window);
  expect(screen.getByText('洗衣妇')).toBe(role);
  fireEvent.click(role);
  expect(screen.queryByText('洗衣妇')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'返回主持'}));
  expect(screen.queryByRole('dialog')).toBeNull();
});
