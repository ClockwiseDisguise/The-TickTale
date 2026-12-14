// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { hostSnapshot, room, targetAction } from '../fixtures/snapshots';
import { SectsDecisionAction } from '../../src/features/game/night/SectsDecisionAction';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Storyteller per-enforcer ruling cards & force-finish relocation', () => {
  it('shows only current daytime actions while retaining daytime decisions and completed actions', () => {
    const action = targetAction('Fortuneteller');
    const snapshot = hostSnapshot({ phase: 'day', round: 2, queue: [
      { ...action, id: 'last-night', groupId: 'last-night', phaseKey: 'N2', stage: 'complete', status: 'done', decision: undefined },
      { ...action, id: 'old-day', groupId: 'old-day', roleId: 'Gossip', phaseKey: 'D1', stage: 'complete', status: 'done', decision: undefined },
      { ...action, id: 'day-result', groupId: 'day-result', roleId: 'Slayer', phaseKey: 'D2', stage: 'complete', status: 'done', decision: undefined },
      { ...action, id: 'day-pending', groupId: 'day-pending', roleId: 'Artist', phaseKey: 'D2' },
    ] });
    const props = { room, send: () => true, begin: () => {}, now: 0, confirm: () => {} };
    const view = render(<DecisionsPanel {...props} snapshot={snapshot} />);
    expect(screen.queryByRole('tab', { name: '占卜师' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '造谣者' })).toBeNull();
    expect(screen.getByRole('tab', { name: '猎手' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '艺术家' })).toBeTruthy();
    view.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, queue: [snapshot.queue[0]!] }} />);
    expect(screen.getByText('当前暂无待处理白天决策')).toBeTruthy();
    view.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, queue: [action] }} />);
    expect(screen.getByRole('tab', { name: '占卜师' })).toBeTruthy();
  });

  it('renders madness ruling targets with the original ability tokens instead of evidence', () => {
    const base = targetAction('Cerenovus');
    const action = { ...base, stage: 'decision' as const, decision: { ...base.decision!, kind: 'storyteller' as const,
      type: 'madness' as const, madness: { type: 'madness' as const, player: { seat: 2, alive: true }, role: 'washerwoman', evidence: '旧的原因' } } };
    render(<SectsDecisionAction action={action} snapshot={hostSnapshot()} send={() => true} begin={() => {}} />);
    const targets = screen.getByRole('region', { name: '能力选择的对象' });
    expect(targets.querySelectorAll('.information-card__item')).toHaveLength(2);
    expect(targets.textContent).toContain('玩家2');
    expect(targets.textContent).toContain('洗衣妇');
    expect(screen.queryByText('旧的原因')).toBeNull();
  });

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

    fireEvent.click(screen.getByRole('tab', { name: /洗脑师/ }));
    expect(screen.getByText('4 号今天有没有努力让大家相信自己是共情者？')).toBeTruthy();
    expect(screen.getByRole('tabpanel').querySelector('.action-shell__effects')?.textContent).toBe('当前行动不受任何特殊效果影响');
    const cerenovusTargets = screen.getByRole('region', { name: '能力选择的对象' });
    expect(cerenovusTargets.querySelectorAll('.information-card__item')).toHaveLength(2);
    expect(cerenovusTargets.textContent).toContain('玩家4');
    expect(cerenovusTargets.textContent).toContain('共情者');

    // Switch to Harpy card and verify target + accused player are displayed
    fireEvent.click(screen.getByRole('tab', { name: /鹰身女妖/ }));
    expect(document.body.textContent).toContain('4号 玩家4');
    expect(document.body.textContent).toContain('1号 玩家1');
    expect(screen.queryByRole('textbox')).toBeNull();
    const targets = screen.getByRole('region', { name: '能力选择的对象' });
    expect(targets.querySelectorAll('.information-card__item')).toHaveLength(2);
    expect(targets.textContent).toContain('玩家4');
    expect(targets.textContent).toContain('玩家1');
    expect(within(targets).getAllByRole('listitem').map(item => item.textContent)).toEqual(['4号 玩家4指认者', '1号 玩家1被指认者']);
    fireEvent.click(screen.getByRole('button', { name: '裁定是否有人死亡' }));
    expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's4', intentId: expect.any(String) });

    // Switch to Pixie card and verify roleInPlay is displayed
    fireEvent.click(screen.getByRole('tab', { name: /小精灵/ }));
    expect(document.body.textContent).toContain('洗衣妇');
  });

  it('keeps a madness judgment retry stable after remounting and permits another judgment', () => {
    const snapshot = hostSnapshot({ phase: 'day' });
    snapshot.secretSeats[0]!.trueRole = 'Mutant';
    const send = vi.fn(() => true);
    const props = { room, snapshot, send, begin: () => {}, now: 0, confirm: () => {} };
    const view = render(<DecisionsPanel {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '裁定是否处决' }));
    const original = send.mock.calls[0];
    expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
    view.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, commandFailure: 1 } }} />);
    view.unmount();
    const reopened = render(<DecisionsPanel {...props} />);
    expect(screen.getByRole('region', { name: '能力选择的对象' }).querySelector('button')).toBeNull();
    expect(screen.getByRole('button', { name: '重新提交' }).closest('.action-shell__footer-actions')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
    expect(send.mock.calls.at(-1)).toEqual(original);
    expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '再次判定' }));
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls.at(-1)).not.toEqual(original);
    reopened.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, busy: true } }} />);
    reopened.rerender(<DecisionsPanel {...props} />);
    reopened.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, network: { ...snapshot.network, commandFailure: 1 } }} />);
    expect(screen.queryByRole('button', { name: '重新提交' })).toBeNull();
  });

  it('retries a pre-update submission with its original payload without requesting another reason', () => {
    const snapshot = hostSnapshot({ phase: 'day' });
    snapshot.secretSeats[0]!.trueRole = 'Mutant';
    sessionStorage.setItem('madness-ruling:1:day:1:__madness:mutant:s1', JSON.stringify({
      id: 's1', text: '更新前已提交的原因', intentId: 'original-intent',
    }));
    snapshot.network.commandFailure = 1;
    const send = vi.fn(() => true);
    render(<DecisionsPanel room={room} snapshot={snapshot} send={send} begin={() => {}} now={0} confirm={() => {}} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新提交' }));
    expect(send).toHaveBeenCalledWith({ type: 'judgeMadness', id: 's1', text: '更新前已提交的原因', intentId: 'original-intent' });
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
