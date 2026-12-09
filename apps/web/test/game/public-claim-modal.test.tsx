// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { PublicClaimModal } from '../../src/features/game/day/PublicClaimModal';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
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
    fireEvent.click(within(dialog).getByRole('button', { name: '发动猎手射击' }));
    expect(commands.at(-1)).toMatchObject({ type: 'slayerClaim', id: 's2' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. Gossip
    fireEvent.click(within(dialog).getByRole('tab', { name: /造谣者/ }));
    fireEvent.change(within(dialog).getByLabelText('公开声明内容'), { target: { value: '2号是恶魔' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '发表公开造谣' }));
    expect(commands.at(-1)).toMatchObject({ type: 'publicClaim', text: '2号是恶魔' });

    // 3. Alsaahir
    fireEvent.click(within(dialog).getByRole('tab', { name: /戏法师/ }));
    fireEvent.change(within(dialog).getByLabelText('选择邪恶玩家'), { target: { value: 's2' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '恶魔' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '加入' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /公开指出邪恶/ }));
    expect(commands.at(-1)).toMatchObject({ type: 'alsaahirClaim', teamGuesses: [{ id: 's2', team: 'demon' }] });

    // 4. Psychopath
    fireEvent.click(within(dialog).getByRole('tab', { name: /精神病患者/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /3号/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '发动公开击杀' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'psychopath', text: 's3' });

    // 5. Cultleader
    fireEvent.click(within(dialog).getByRole('tab', { name: /异教领袖/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '发起教派仪式' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'cultleader' });

    // 6. Damsel
    fireEvent.click(within(dialog).getByRole('tab', { name: /落难少女/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /4号/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '公开猜测落难少女' }));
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
    fireEvent.click(within(dialog).getByRole('button', { name: '公开宣称哥布林' }));
    expect(commands.at(-1)).toMatchObject({ type: 'customClaim', key: 'goblin' });
  });
});
