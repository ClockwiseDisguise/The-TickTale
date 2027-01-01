// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mockResizeObserver } from '../fixtures/browser';
import { ownDayAbilityKinds } from '../../src/features/game/day/DayAbilityCard';
import { dayCommand } from '../../src/features/game/day/dayCommand';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };

beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('亡骨魔剧本中的死亡精神病患者可以在提名前声明击杀，每天一次', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 2, myRole: { roleId: 'Psychopath', faction: 'evil' } });
  const snapshot = { ...base, script: { ...base.script!, roles: ['Psychopath', 'Vigormortis'] },
    seats: base.seats.map(seat => seat.id === base.selfSeatId ? { ...seat, alive: false } : seat) };
  expect(ownDayAbilityKinds(snapshot)).toEqual(['Psychopath']);
  expect(ownDayAbilityKinds({ ...snapshot, dayStage: 'nominations' })).toEqual([]);
  expect(ownDayAbilityKinds({ ...snapshot, usedDeclarationsToday: ['psychopath'] })).toEqual([]);
  expect(ownDayAbilityKinds({ ...snapshot, script: { ...snapshot.script, roles: ['Psychopath', 'Imp'] } })).toEqual([]);
});

it('opens the refreshed native day ability ahead of a shared minion guess', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 2, myRole: { roleId: 'Psychopath', faction: 'evil' } });
  const snapshot = { ...base, script: { ...base.script!, roles: ['Psychopath', 'Damsel'] } };
  expect(ownDayAbilityKinds(snapshot)).toEqual(['Psychopath', 'DamselGuess']);
  render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={vi.fn()} begin={vi.fn()} now={0} />);
  expect(screen.getByRole('button', { name: '选择击杀目标' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '下一张' }));
  expect(screen.getByRole('button', { name: '选择猜测的落难少女' })).toBeTruthy();
});

it('retains only the player’s own published target after spending their declaration', () => {
  const snapshot = playerSnapshot({ phase: 'day', round: 2, myRole: { roleId: 'Klutz', faction: 'good' },
    usedDeclarationsToday: ['custom'], journal: [1, 2].map(seat => journalEntry(seat, {
      type: 'public.claim', seat, claim: { type: 'custom', tag: 'klutz', text: String(seat + 1) },
    }, { day: 2, phase: 'day' })) });
  render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={vi.fn()} begin={vi.fn()} now={0} />);
  const panel = screen.getByRole('tabpanel');
  expect(panel.textContent).toContain('2号');
  expect(panel.textContent).not.toContain('3号');
  expect(within(panel).getAllByRole('button')).toEqual([within(panel).getByRole('button', { name: '技能说明' })]);
});

it('uses private receipts when the journal has not loaded and honors renewed charges', () => {
  const snapshot = playerSnapshot({ phase: 'day', round: 2, myRole: { roleId: 'Artist', faction: 'good' },
    journal: [], nightInformation: [{ id: 'a', round: 1, phaseKey: 'D1', channel: 'ability',
      messageType: 'artistAnswer', sourceRoleId: 'Artist', playerIds: [], text: '是' }] });
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  expect(ownDayAbilityKinds({ ...snapshot, dayAbilities: [{ role: 'artist', epoch: 'renewed', remaining: 1 }] })).toEqual(['Artist']);
  const savant = playerSnapshot({ ...snapshot, myRole: { roleId: 'Savant', faction: 'good' },
    nightInformation: [{ ...snapshot.nightInformation![0]!, messageType: 'savantStatements', sourceRoleId: 'Savant' }] });
  expect(ownDayAbilityKinds(savant)).toEqual(['Savant']);
  expect(ownDayAbilityKinds({ ...savant, round: 1 })).toEqual([]);
});

it('书生猜测只展示给收到通知且未提交的座位，也可选择死者', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'complete', round: 2, myRole: { roleId: 'Imp', faction: 'evil' } });
  const ability = { role: 'shusheng', guessRole: 'shusheng', epoch: 'invited', remaining: 1 };
  const targetId = base.seats[1]!.id;
  const snapshot = { ...base, dayAbilities: [ability], seats: base.seats.map(s => s.id === targetId ? { ...s, alive: false } : s) };
  expect(ownDayAbilityKinds(base)).toEqual([]);
  expect(ownDayAbilityKinds({ ...base, myRole: { roleId: 'Shusheng', faction: 'good' } })).toEqual([]);
  expect(ownDayAbilityKinds({ ...snapshot, dayAbilities: [{ ...ability, remaining: 0 }] })).toEqual([]);
  expect(ownDayAbilityKinds(snapshot)).toEqual(['Shusheng']);
  const begin: BeginSelection = request => request.complete([targetId]);
  render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择猜测的书生' }));
  fireEvent.click(screen.getByRole('button', { name: '提交书生猜测' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'privateVisit', key: 'shusheng', id: targetId }));
  expect(dayCommand({ type: 'privateVisit', key: 'shusheng', id: '2', intentId: 'guess' }, id => id))
    .toEqual({ type: 'privateVisit', request: { type: 'shusheng', question: '2' }, intentId: 'guess' });
});

it('renders Puzzlemaster private visit as a daytime ActionCard in MyRolePanel', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const targetId = base.seats[1]!.id;
  const begin: BeginSelection = (request) => request.complete([targetId]);
  const snapshot = { ...base, myRole: { roleId: 'Puzzlemaster', faction: 'good' as const } };

  const props = { room: playerRoom, snapshot, send, begin, now: 0 };
  const view = render(<MyRolePanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: /选择猜测的醉酒玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: '提交醉酒猜测' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'privateVisit', key: 'puzzlemaster', id: targetId, intentId: expect.any(String),
  }));
  view.unmount();
  const reopened = render(<MyRolePanel {...props} />);
  expect(screen.getByRole('region', { name: '猜测的醉酒玩家' }).textContent).toContain('2号 玩家2');
  expect(screen.getByText('等说书人回复')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '提交醉酒猜测' })).toBeNull();
  reopened.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot,
    dayAbilities: [{ role: 'puzzlemaster', epoch: 'new-ability', remaining: 1 }] }} />);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '提交醉酒猜测' }).disabled).toBe(true);
  expect(screen.queryByText('等说书人回复')).toBeNull();
});

it('renders Goblin claim card during own debate and Cultleader ceremony card during day', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'debate', round: 1 });
  const selfId = base.seats[0]!.id;
  const goblinSnap = {
    ...base,
    selfSeatId: selfId,
    myRole: { roleId: 'Goblin', faction: 'evil' as const },
    nomination: { actorId: base.seats[1]!.id, targetId: selfId, order: [], cursor: 0, votes: {} },
  };
  render(<MyRolePanel room={playerRoom} snapshot={goblinSnap} send={send} begin={() => {}} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开宣称' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'goblin' }));

  cleanup();
  send.mockClear();
  const cultSnap = { ...base, dayStage: 'chat' as const, myRole: { roleId: 'Cultleader', faction: 'good' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={cultSnap} send={send} begin={() => {}} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '发起邀请' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'cultleader' }));
});

it('renders Alsaahir teamGuess card, Psychopath chat kill card, and Minion Damsel guess card', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const s2 = base.seats[1]!.id;
  const begin: BeginSelection = (request) => request.complete([s2]);

  const alsaahirSnap = { ...base, myRole: { roleId: 'Alsaahir', faction: 'good' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={alsaahirSnap} send={send} begin={begin} now={0} />);
  for (const name of ['爪牙', '恶魔']) fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: /2号/ }));
  fireEvent.click(screen.getByRole('button', { name: /公开指认/ }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({
    type: 'alsaahirClaim',
    teamGuesses: [{ id: s2, team: 'demon' }],
  }));

  cleanup();
  send.mockClear();
  const psychoSnap = { ...base, myRole: { roleId: 'Psychopath', faction: 'evil' as const } };
  render(<MyRolePanel room={playerRoom} snapshot={psychoSnap} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择击杀目标/ }));
  fireEvent.click(screen.getByRole('button', { name: '公开杀害' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'customClaim', key: 'psychopath', text: s2 }));

  cleanup();
  send.mockClear();
  const minionSnap = {
    ...base,
    script: base.script ? { ...base.script, roles: [...base.script.roles, 'Damsel'] } : null,
    myRole: { roleId: 'Poisoner', faction: 'evil' as const },
  };
  render(<MyRolePanel room={playerRoom} snapshot={minionSnap} send={send} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: /选择猜测的落难少女/ }));
  fireEvent.click(screen.getByRole('button', { name: '公开猜测' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'damselGuess', id: s2 }));
});

it('keeps Philosopher header and adds inline lead-in when using gained Artist private visit card', () => {
  const send = vi.fn(() => true);
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 1 });
  const snapshot = {
    ...base,
    myRole: { roleId: 'Philosopher', faction: 'good' as const, abilityRoleIds: ['Artist'] },
  };
  const { container } = render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={send} begin={() => {}} now={0} />);
  expect(container.querySelector('.action-shell__ability-lead')?.textContent).toBe('你正在使用艺术家的能力，');
  fireEvent.change(screen.getByRole('textbox', { name: '提问内容' }), { target: { value: '1号是恶魔吗？' } });
  fireEvent.click(screen.getByRole('button', { name: '向说书人提问' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'privateVisit', key: 'artist', text: '1号是恶魔吗？' }));
  expect(screen.getByText('1号是恶魔吗？')).toBeTruthy();
  expect(screen.getByText('等说书人回复')).toBeTruthy();
});

it('offers the Juggler on the first day of a new ability and caps each batch at the remaining guesses', () => {
  const base = playerSnapshot({ phase: 'day', dayStage: 'chat', round: 3, myRole: { roleId: 'Juggler', faction: 'good' },
    dayAbilities: [{ role: 'juggler', epoch: 'new-role', firstDay: 3, remaining: 1 }] });
  const send = vi.fn(() => true);
  const begin: BeginSelection = request => request.complete([request.eligible[0]!]);
  render(<MyRolePanel room={playerRoom} snapshot={base} send={send} begin={begin} now={0} />);
  expect(screen.getByText(/已提交 4 次，草稿 0 次，还可添加 1 次/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '选择玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '猜测角色' }));
  expect(screen.queryByRole('button', { name: '第 2 组玩家' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '公开猜测（1/1）' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'jugglerClaim', ids: [base.seats[0]!.id] }));
});

it('戏子只在剧本中即可向符合资格的恶魔开放私下请求，提交后不重复出现', () => {
  const base = playerSnapshot({ phase:'day', dayStage:'chat', round:2, myRole:{ roleId:'Leviathan', faction:'evil' } });
  const snapshot = { ...base, script:{...base.script!,roles:['Leviathan','Xizi']} };
  const meta = { role:'xiziDeath', remaining:1, epoch:'xizi-2' };
  expect(ownDayAbilityKinds(snapshot)).toEqual([]);
  expect(ownDayAbilityKinds({...snapshot,dayAbilities:[{...meta,remaining:0}]})).toEqual([]);
  const active = {...snapshot,dayAbilities:[meta]};
  const send=vi.fn();
  render(<MyRolePanel room={playerRoom} snapshot={active} send={send} begin={vi.fn()} now={0} />);
  fireEvent.click(screen.getByRole('button',{name:'私下请求死亡'}));
  expect(dayCommand(send.mock.calls[0]![0], id=>id)).toMatchObject({type:'privateVisit',request:{type:'xiziDeath'}});
});
