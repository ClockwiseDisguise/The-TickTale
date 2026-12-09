// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { hostSnapshot, room } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Storyteller per-enforcer ruling cards & force-finish relocation', () => {
  it('hides Tinker, madness cards, and disclosures when none of those roles are in play', () => {
    const daySnap = hostSnapshot({ phase: 'day', dayStage: 'chat' });
    const { unmount } = render(
      <DecisionsPanel room={room} snapshot={daySnap} send={() => true} begin={() => {}} now={0} confirm={() => {}} />,
    );
    expect(screen.getByText('当前暂无待处理白天决策')).toBeTruthy();
    expect(screen.queryByText('疯狂判定')).toBeNull();
    expect(screen.queryByText('说书人裁定死亡')).toBeNull();
    expect(screen.queryByText('异常结束对局')).toBeNull();
    unmount();

    const nightSnap = hostSnapshot({ phase: 'night' });
    render(<DecisionsPanel room={room} snapshot={nightSnap} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
    expect(screen.queryByText('疯狂判定')).toBeNull();
    expect(screen.queryByText('说书人裁定死亡')).toBeNull();
    expect(screen.queryByText('异常结束对局')).toBeNull();
  });

  it('renders independent enforcer cards for Cerenovus, Harpy, Mutant, Pixie, and Tinker', () => {
    const base = hostSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
    const snapshot = {
      ...base,
      secretSeats: [
        { ...base.secretSeats[0]!, trueRole: 'Tinker' },
        { ...base.secretSeats[1]!, trueRole: 'Mutant' },
        { ...base.secretSeats[2]!, trueRole: 'Pixie' },
        { ...base.secretSeats[3]!, trueRole: 'Washerwoman' },
        { ...base.secretSeats[4]!, trueRole: 'Cerenovus' },
        { ...base.secretSeats[5]!, trueRole: 'Harpy' },
        { ...base.secretSeats[6]!, trueRole: 'Imp' },
      ],
      journal: [
        {
          id: 'j1', seq: 1, day: 1, phase: 'night' as const, category: 'ability' as const, audience: { kind: 'seat' as const, seat: 4 },
          event: { type: 'information.received' as const, channel: 'ability' as const, recipientSeat: 4, actualMessage: { type: 'madness' as const, source: 'cerenovus' as const, role: 'empath', untilDawn: 2 } },
        },
        {
          id: 'j2', seq: 2, day: 1, phase: 'night' as const, category: 'ability' as const, audience: { kind: 'seat' as const, seat: 4 },
          event: { type: 'information.received' as const, channel: 'ability' as const, recipientSeat: 4, actualMessage: { type: 'madnessAlignment' as const, player: { seat: 1 }, alignment: 'evil' as const } },
        },
        {
          id: 'j3', seq: 3, day: 1, phase: 'night' as const, category: 'ability' as const, audience: { kind: 'seat' as const, seat: 3 },
          event: { type: 'information.received' as const, channel: 'ability' as const, recipientSeat: 3, actualMessage: { type: 'roleInPlay' as const, role: 'washerwoman' } },
        },
      ],
    };
    const send = vi.fn(() => true);
    render(<DecisionsPanel room={room} snapshot={snapshot} send={send} begin={() => {}} now={0} confirm={(_t, _b, a) => a()} />);

    // Queue shows each enforcer separately
    expect(screen.getByRole('tab', { name: /修补匠/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /洗脑师/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /鹰身女妖/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /畸形秀演员/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /小精灵/ })).toBeTruthy();

    // Switch to Harpy card and verify target + accused player are displayed
    fireEvent.click(screen.getByRole('tab', { name: /鹰身女妖/ }));
    expect(document.body.textContent).toContain('4号 玩家4');
    expect(document.body.textContent).toContain('1号 玩家1');
    fireEvent.change(screen.getByRole('textbox', { name: '疯狂行为证据' }), { target: { value: '帮1号辩护' } });
    fireEvent.click(screen.getByRole('button', { name: '判定鹰身女妖疯狂效果' }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'judgeMadness', id: 's4', text: '帮1号辩护' }));

    // Switch to Pixie card and verify roleInPlay is displayed
    fireEvent.click(screen.getByRole('tab', { name: /小精灵/ }));
    expect(document.body.textContent).toContain('洗衣妇');
  });

  it('places 异常结束对局 inside SettingsPanel during active game phases', () => {
    const send = vi.fn(() => true);
    const snapshot = hostSnapshot({ phase: 'day', dayStage: 'chat' });
    render(
      <SettingsPanel room={room} snapshot={snapshot} send={send} begin={() => {}} now={0}
        confirm={(_t, _b, action) => action()} distribute={() => {}}
        canTakeStoryteller={false} canUseAiStoryteller={false}
        onTakeStoryteller={() => {}} onUseAiStoryteller={() => {}} />,
    );
    expect(screen.getByText('异常结束对局')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '邪恶' }));
    fireEvent.click(screen.getByRole('button', { name: '强制结束本局' }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'forceFinish', faction: 'evil' }));
  });

  it('merges multi-role outsider adjustments into a single discrete pill bar in SettingsPanel', () => {
    const send = vi.fn(() => true);
    const snapshot = hostSnapshot({
      phase: 'setup',
      outsiderAdjustments: [
        { seat: 1, options: [-1, 1] },
        { seat: 2, options: [0, 1] },
      ],
    });
    render(
      <SettingsPanel room={room} snapshot={snapshot} send={send} begin={() => {}} now={0}
        confirm={() => {}} distribute={() => {}}
        canTakeStoryteller={false} canUseAiStoryteller={false}
        onTakeStoryteller={() => {}} onUseAiStoryteller={() => {}} />,
    );
    const group = screen.getByRole('radiogroup', { name: '调整外来者数量' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map(el => el.textContent)).toEqual(['-1', '0', '+1', '+2']);
    fireEvent.click(within(group).getByRole('radio', { name: '+2' }));
    expect(send).toHaveBeenCalledWith({ type: 'outsiderAdjustment', id: '1', value: 1 });
    expect(send).toHaveBeenCalledWith({ type: 'outsiderAdjustment', id: '2', value: 1 });
  });
});
