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
