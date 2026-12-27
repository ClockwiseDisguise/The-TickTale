// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { ShowInformation } from '../../src/features/single-player/live-storytelling/ShowInformation';
import { PrivacyScreen, readPresentation } from '../../src/features/single-player/live-storytelling/presentation';
import { SimulationSession } from '../../src/features/single-player/session';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

it('魔典分开按住查看身份和记录，拖动翻阅，松手、取消或授权失效都清空内容', () => {
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [],
    liveLocked: true, liveGrantId: 'active', snapshot: networkSnapshot() };
  const result = { seat: 4, grimoire: { actorSeat: 4, id: 'active', state: 'viewing',
    players: ['washerwoman', 'soldier', 'mayor', 'spy', 'imp'].map((role, i) => ({
      seat: i + 1, role, alignment: i < 3 ? 'good' : 'evil', drunk: false, poisoned: i === 1,
      alive: true, deadVoteAvailable: true, perceivedRole: null,
    })),
    records: [{ kind: 'pair', sourceSeat: 1, targets: [2, 3] }, { kind: 'bluffs', sourceSeat: 5, roles: ['chef'] }],
  } };
  const content = readPresentation(4, { state, result })[0]!;
  const view = (liveGrantId: string) => <PrivacyScreen content={content} state={{ ...state, liveGrantId }} hide={() => {}} onReturn={() => {}} />;
  const { rerender } = render(view('active'));
  const identity = screen.getByRole('button', { name: '按住看身份' });
  const records = screen.getByRole('button', { name: '按住看记录' });
  records.setPointerCapture = () => {};
  records.hasPointerCapture = () => true;
  const touch = { button: 0, isPrimary: true, pointerId: 1, pointerType: 'touch' };
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).not.toMatch(/洗衣妇|厨师|士兵/);
  fireEvent.keyDown(identity, { key: 'Enter' });
  expect(screen.getByText('士兵')).toBeTruthy();
  expect(screen.queryByText('厨师')).toBeNull();
  fireEvent.keyUp(identity, { key: 'Enter' });
  expect(dialog.querySelector('img')).toBeNull();
  fireEvent.pointerDown(records, { ...touch, clientY: 300 });
  expect(screen.getByText('2号、3号')).toBeTruthy();
  expect(screen.getByText('厨师')).toBeTruthy();
  expect(screen.getByText('中毒')).toBeTruthy();
  expect(dialog.textContent).not.toMatch(/士兵|市长/);
  fireEvent.pointerMove(records, { ...touch, clientY: 200 });
  expect(screen.getByRole('list').parentElement!.scrollTop).toBe(100);
  fireEvent.pointerCancel(records, touch);
  expect(screen.queryByRole('list')).toBeNull();
  fireEvent.pointerDown(records, touch);
  rerender(view('other-grant'));
  expect(dialog.textContent).not.toMatch(/洗衣妇|厨师|士兵|中毒|按住/);
  rerender(view('active'));
  expect(screen.queryByRole('list')).toBeNull();
});

it.each(['按住给 1 号看', '按住查看'])('%s 阻止原生长按选词，松手或系统取消后立即遮屏', async name => {
  mockDialogMethods();
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const result = { seat: 1, identity: { role: 'washerwoman', alignment: 'good' } };
  const session = new SimulationSession(state, async () => ({ state, result }));
  const host = name === '按住给 1 号看';
  render(host ? <LiveProvider session={session} state={state}><ShowInformation seat={1} /></LiveProvider>
    : <PrivacyScreen state={{ ...state, liveLocked: true }} content={readPresentation(1, { state, result })[0]!}
        hide={() => {}} onReturn={() => {}} />);
  const button = screen.getByRole('button', { name });
  button.setPointerCapture = () => {};
  const touch = { pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true };
  for (const release of [fireEvent.pointerUp, fireEvent.pointerCancel]) {
    expect(fireEvent.pointerDown(button, touch)).toBe(false);
    expect(fireEvent.touchStart(button)).toBe(false);
    await screen.findByText('洗衣妇');
    expect(fireEvent(button, new Event('selectstart', { bubbles: true, cancelable: true }))).toBe(false);
    expect(fireEvent.contextMenu(button)).toBe(false);
    expect(screen.getByText('洗衣妇')).toBeTruthy();
    release(button, touch);
    expect(screen.queryByText('洗衣妇')).toBeNull();
    expect(screen.getByText('已遮屏')).toBeTruthy();
    if (host) fireEvent.click(screen.getByRole('button', { name: '返回主持' }));
  }
});
