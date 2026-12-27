// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { PresentationButton } from '../../src/features/single-player/live-storytelling/PresentationButton';
import { ShowInformation } from '../../src/features/single-player/live-storytelling/ShowInformation';
import { PrivacyScreen, readPresentation } from '../../src/features/single-player/live-storytelling/presentation';
import { SimulationSession } from '../../src/features/single-player/session';
import { mockResizeObserver } from '../fixtures/browser';
import { journalEntry } from '../fixtures/journal';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, networkSnapshot } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
