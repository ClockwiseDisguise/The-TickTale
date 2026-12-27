// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { reviewDeclarationForTest } from '../../../../packages/room/test/day-test-helpers';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { GameRoom } from '../../src/features/game/GameRoom';
import { projectSnapshot } from '../../src/features/game/adapter/projectSnapshot';
import { PublicClaimModal } from '../../src/features/game/day/PublicClaimModal';
import { dayCommand } from '../../src/features/game/day/dayCommand';
import { ownDayAbilityKinds } from '../../src/features/game/day/DayAbilityCard';
import { DeclarationReviewCard } from '../../src/features/game/day/DeclarationReviewCard';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
import type { Command } from '../../src/features/game/model';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { networkSnapshot, playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';
import { host, session } from './jinx-room-fixture';

const playerRoom = { ...room, viewer: 'player' as const };
const script = { id: 'show', name: '演出', roles: ['Yishi', 'Geling', 'Slayer', 'Goblin', 'Leviathan'], minPlayers: 5, maxPlayers: 5 };
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
  mockDialogMethods();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([true, false])('驿使选角和歌伶假称只依赖当前剧本，代录 %s', live => {
  const send = vi.fn((_command: Command) => true);
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'chat', script, myRole: { roleId: 'Slayer', faction: 'good' } });
  render(<PublicClaimModal snapshot={snapshot} send={send} onClose={() => {}}
    recording={live ? { name: '玩家', visits: [], busy: false, error: '' } : undefined} />);
  fireEvent.click(screen.getByRole('tab', { name: /驿使/ }));
  click(live ? '记录声明' : '声明在场');
  expect(send).not.toHaveBeenCalled();
  click('利维坦');
  click(live ? '记录声明' : '声明在场');
  const declaration = send.mock.calls[0]![0];
  if (declaration.type !== 'customClaim') throw new Error('expected customClaim');
  expect(dayCommand(declaration, id => id.toLowerCase())).toMatchObject({
    type: 'publicClaim', claim: { type: 'custom', tag: 'yishi', text: 'leviathan' },
  });
  fireEvent.click(screen.getByRole('tab', { name: /歌伶/ }));
  click(live ? '记录演出' : '发起演出');
  expect(send.mock.calls[1]![0]).toMatchObject({ type: 'customClaim', key: 'geling' });
});

it('驿使本人可从角色卡声明，收到过两种答案后不再保留待办', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'chat', script, myRole: { roleId: 'Yishi', faction: 'good' } });
  const send = vi.fn(() => true);
  render(<MyRolePanel snapshot={snapshot} room={playerRoom} now={0} send={send} begin={request => request.complete(['Geling'])} />);
  click('选择声明在场的角色');
  click('声明在场');
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'yishi', text: 'Geling' }));
  expect(ownDayAbilityKinds({ ...snapshot, dayAbilities: [{ role: 'yishi', epoch: 'initial', remaining: 0 }] })).toEqual([]);
});

it('说书人受理歌伶后，玩家卡从举手切换到只含报名者的多选，名单进入回看', async () => {
  let now = 1000;
  const { game, read } = await session(script.roles.map(role => role.toLowerCase()), [], undefined, undefined, () => now);
  const viewer = { kind: 'player', seat: 2 } as const;
  const player = () => {
    const latest = { ...networkSnapshot(), game: mapGameSnapshot(game.snapshot(viewer)) };
    const entries = [...game.journalPage(viewer, { afterOffset: 0, epoch: 'initial', limit: 500 }).entries];
    return projectSnapshot({ latest, room: playerRoom, local: undefined, isStoryteller: false, selfSeat: 2,
      uiRole: id => id ? journalRoleId(id) : '', drafts: { notices: {}, noticeVersions: {}, information: {}, bluffs: {} },
      submitted: new Set(), accepted: new Set(), journal: { entries, epoch: 'initial' },
      connectionState: 'connected', busy: false, error: undefined, now: () => now });
  };
  function checkReopenedRoom() {
    const store = snapshotStore(player());
    const view = render(<GameRoom room={playerRoom} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(screen.queryByRole('dialog', { name: '我的声明' })).toBeNull();
    expect(view.container.querySelector('.game-workspace')?.hasAttribute('inert')).toBe(false);
    view.unmount();
  }
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const send = vi.fn((_command: Command) => true);
    const actor = render(<MyRolePanel snapshot={player()} room={playerRoom} send={send} begin={() => {}} now={now} />);
    click('发起演出');
    const geling = send.mock.calls[0]![0];
    expect(geling).toMatchObject({ type: 'customClaim', key: 'geling' });
    actor.unmount();
    const show = game.dispatch({ type: 'publicClaim', claim: { type: 'custom', tag: 'geling', text: geling.type === 'customClaim' ? geling.text ?? '' : '' }, intentId: 'show' }, viewer);
    void show.catch(() => {});
    await expect.poll(() => game.snapshot(host).pendingDeclarationReview?.actor).toBe(2);
    const hostView = read().snapshot;
    const review = render(<DeclarationReviewCard snapshot={hostView} review={hostView.pendingDeclarationReview}
      send={send} now={now} begin={() => {}} />);
    click('开始报名');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'reviewDeclaration', actorId: '2', yes: true }));
    review.unmount();
    await reviewDeclarationForTest(game);
    await expect.poll(() => game.pending.length).toBe(5);
    checkReopenedRoom();
    const form = render(<MyRolePanel snapshot={player()} room={playerRoom} send={send} begin={() => {}} now={now} />);
    click('举手报名');
    click('确认选择');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'answer', answer: 'attend' }));
    form.unmount();
    for (const decision of [...game.pending]) game.answer(decision.id, [2, 3, 5].includes(decision.ownerSeat!) ? 'attend' : 'skipShow', false);
    await expect.poll(() => game.pending.length).toBe(1);
    checkReopenedRoom();
    const picker = vi.fn();
    render(<MyRolePanel snapshot={player()} room={playerRoom} send={send} now={now} begin={picker} />);
    const options = within(screen.getByRole('group', { name: '选择观众' })).getAllByRole('button');
    expect(options.map(button => button.textContent)).toEqual([expect.stringContaining('2号'), expect.stringContaining('3号'), expect.stringContaining('5号')]);
    expect(screen.getByRole('button', { name: '本次不选观众' })).toHaveProperty('disabled', false);
    fireEvent.click(options[1]!);
    fireEvent.click(options[2]!);
    expect(picker).not.toHaveBeenCalled();
    click('确认观众（2人）');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'submitAction', ids: ['3', '5'] }));
    game.answer(game.pending[0]!.id, [3, 5], false);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    now = game.snapshot(host).declarationPresentation!.revealAt;
    game.tick();
    await show;
    const store = snapshotStore(player());
    render(<GameRoom room={playerRoom} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(screen.getByRole('dialog', { name: '公开声明' }).textContent).toContain('2号的演出观众：3号、5号。');
    expect(read().log.join('')).toContain('2号的演出观众：3号、5号。');
    expect(ownDayAbilityKinds(player())).not.toContain('Geling');
  } finally { game.close(); }
});
