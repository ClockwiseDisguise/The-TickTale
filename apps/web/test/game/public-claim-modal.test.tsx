// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { DayDraftProvider } from '../../src/features/game/day/DayForm';
import { DayAbilityCard } from '../../src/features/game/day/DayAbilityCard';
import { PublicClaimModal } from '../../src/features/game/day/PublicClaimModal';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
  mockDialogMethods();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fullScriptSnapshot(overrides: Partial<RoomSnapshot> = {}): RoomSnapshot {
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', ...overrides });
  return {
    ...base,
    script: {
      ...(base.script ?? { id: 'custom', name: '实验测试剧本', roles: [], minPlayers: 5, maxPlayers: 15 }),
      roles: [
        'Slayer', 'Gossip', 'Juggler', 'Moonchild', 'Klutz',
        'Goblin', 'Alsaahir', 'Psychopath', 'Cultleader', 'Damsel',
        'Imp', 'Washerwoman',
      ],
    },
  };
}

describe('PublicClaimModal & SeatRing entry', () => {
  it('shares a draft and retry intent between modal and card without carrying it to another viewer', () => {
    const snapshot = fullScriptSnapshot({ myRole: { roleId: 'Gossip', faction: 'good' } });
    const send = vi.fn((_command: Command) => true);
    const view = (modal: boolean, failures: number, scope = 'A') => {
      const next = { ...snapshot, network: { ...snapshot.network, commandFailure: failures } };
      return <DayDraftProvider scope={scope}>
        {modal ? <PublicClaimModal snapshot={next} send={send} onClose={() => {}} />
          : <DayAbilityCard kind="Gossip" snapshot={next} begin={() => {}} send={send} />}
      </DayDraftProvider>;
    };
    const { rerender } = render(view(true, 2));
    fireEvent.click(screen.getByRole('tab', { name: /造谣者/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '今天有人中毒。' } });
    rerender(view(false, 2));
    expect(screen.getByRole('textbox')).toHaveProperty('value', '今天有人中毒。');
    fireEvent.click(screen.getByRole('button', { name: '公开造谣' }));
    expect(screen.getByText('已提交')).toBeTruthy();
    rerender(view(true, 3));
    fireEvent.click(screen.getByRole('tab', { name: /造谣者/ }));
    fireEvent.click(screen.getByRole('button', { name: '公开造谣' }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    rerender(view(false, 3, 'B'));
    expect(screen.getByRole('textbox')).toHaveProperty('value', '');
  });

  it.each([true, false])('submits both filled guesses and blocks a half row (live=%s)', live => {
    const send = vi.fn(() => true);
    render(<PublicClaimModal snapshot={fullScriptSnapshot()} send={send} onClose={() => {}}
      recording={live ? { name: '小满', visits: [], busy: false, error: '' } : undefined} />);
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(screen.getByRole('tab', { name: /杂耍艺人/ }));
    const submit = live ? /记录声明/ : /公开猜测/;
    click('选择玩家'); click(/2号/); click('猜测角色'); click('小恶魔');
    click('第 2 组玩家'); click(/2号/); click(submit);
    expect(send).not.toHaveBeenCalled();
    click('第 2 组角色'); click('洗衣妇'); click(submit);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ids: ['s2','s2'], roleIds: ['Imp','Washerwoman'] }));
  });
  it('renders 发表公开声明 trigger below table heading for players during day and hides old desktop 公开声明 tab', () => {
    const snapshot = fullScriptSnapshot();
    const store = snapshotStore(snapshot);
    render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);

    expect(screen.queryByRole('tab', { name: '公开声明' })).toBeNull();
    const trigger = screen.getByRole('button', { name: '发表公开声明' });
    expect(trigger.closest('.table-status__identity')).not.toBeNull();

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: '发表公开声明' })).toBeTruthy();
  });

  it('hides 发表公开声明 trigger during night, setup, or for storytellers', () => {
    const night = fullScriptSnapshot({ phase: 'night' });
    const nightStore = snapshotStore(night);
    const { unmount } = render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => nightStore.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(screen.queryByRole('button', { name: '发表公开声明' })).toBeNull();
    unmount();

    const hostBase = hostSnapshot({ phase: 'day' });
    const hostDay: RoomSnapshot = { ...hostBase, script: { ...hostBase.script!, roles: [...hostBase.script!.roles, 'Slayer'] } };
    const hostStore = snapshotStore(hostDay);
    render(<GameRoom room={{ ...room, viewer: 'storyteller' }} adapterFactory={() => hostStore.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(screen.queryByRole('button', { name: '发表公开声明' })).toBeNull();
  });

  it('submits Slayer, Gossip, Alsaahir, Psychopath, Cultleader, and Damsel public claims inside the modal', () => {
    const commands: Command[] = [];
    const send = vi.fn((command: Command) => { commands.push(command); return true; });
    const onClose = vi.fn();
    const snapshot = fullScriptSnapshot();

    const { unmount } = render(<PublicClaimModal snapshot={snapshot} send={send} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: '发表公开声明' });

    // 1. Slayer (default)
    fireEvent.click(within(dialog).getByRole('radio', { name: /2号/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '公开射击' }));
    expect(commands.at(-1)).toMatchObject({ type: 'slayerClaim', id: 's2' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. Gossip
    fireEvent.click(within(dialog).getByRole('tab', { name: /造谣者/ }));
    fireEvent.change(within(dialog).getByLabelText('公开声明内容'), { target: { value: '2号是恶魔' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '公开造谣' }));
    expect(commands.at(-1)).toMatchObject({ type: 'publicClaim', text: '2号是恶魔' });

    // 3. Alsaahir
    fireEvent.click(within(dialog).getByRole('tab', { name: /戏法师/ }));
    const groupSeat = (name: string, seat: RegExp) => within(within(dialog).getByRole('group', { name })).getByRole('button', { name: seat });
    fireEvent.click(groupSeat('爪牙', /2号/));
    fireEvent.click(groupSeat('爪牙', /3号/));
    fireEvent.click(groupSeat('恶魔', /2号/));
    expect(groupSeat('爪牙', /2号/).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(within(dialog).getByRole('button', { name: /公开指认/ }));
    expect(commands.at(-1)).toMatchObject({ type: 'alsaahirClaim', teamGuesses: [{ id: 's3', team: 'minion' }, { id: 's2', team: 'demon' }] });

    // 4. Psychopath
    fireEvent.click(within(dialog).getByRole('tab', { name: /精神病患者/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /3号/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '公开杀害' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'psychopath', text: 's3' });

    // 5. Cultleader
    fireEvent.click(within(dialog).getByRole('tab', { name: /异教领袖/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '发起邀请' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'cultleader' });

    // 6. Damsel
    fireEvent.click(within(dialog).getByRole('tab', { name: /落难少女/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /4号/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '公开猜测' }));
    expect(commands.at(-1)).toMatchObject({ type: 'damselGuess', id: 's4' });

    unmount();
  });

  it('enables Goblin claim only when nominated in debate stage', () => {
    const commands: Command[] = [];
    const send = vi.fn((command: Command) => { commands.push(command); return true; });
    const snapshot = fullScriptSnapshot({
      dayStage: 'debate',
      nomination: { actorId: 's2', targetId: 's1', order: ['s2'], cursor: 0, votes: {} },
    });
    render(<PublicClaimModal snapshot={snapshot} send={send} onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: '发表公开声明' });
    fireEvent.click(within(dialog).getByRole('tab', { name: /哥布林/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '公开宣称' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'goblin' });
  });
});
