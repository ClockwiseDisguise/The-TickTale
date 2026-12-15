// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { playerSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import { informationReceipt, journalPhase, ownInformationEntries } from '../../src/features/game/journal/journalRendering';
import { ReceivedNightInformation } from '../../src/features/game/night/NightInformation';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';

afterEach(() => { cleanup(); sessionStorage.clear(); });
const snapshot = playerSnapshot;
it('shows the Minion team with an explicit absence of Demon candidates', () => {
 render(<ReceivedNightInformation seats={snapshot().seats} information={[{id:'minions-only',channel:'setup',messageType:'teamRecognition',sourceRoleId:'',sourceLabel:'邪恶互认',round:1,playerIds:[],text:'',recognition:{audience:'minions',demonId:'',demonIds:[],minionIds:['s5','s6']}}]} />);
 const card = screen.getByRole('region',{name:'邪恶互认'});
 expect(within(card).getByText('本次未展示恶魔')).toBeTruthy();
 expect(within(card).queryByText('没有恶魔')).toBeNull();
 expect(within(card).getAllByRole('listitem')).toHaveLength(2);
});
function action(roleId:string):NightAction {return {...pairAction(),roleId};}

it.each(['Librarian', 'Investigator'])('%s offers the supplied player pair and compatible roles', roleId => {
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  const item: NightAction = { ...action(roleId), informationChoice: { players: [null, null], roleId: null, eligiblePlayers: [['s2'], ['s4']], eligiblePairs: [['s2', 's4']], eligibleRoles: roleId === 'Librarian' ? ['Saint'] : ['Poisoner'], ready: false } };
  render(<ActionCard action={item} snapshot={snapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 2, eligible: ['s2', 's4'], allowedGroups: [['s2', 's4']] });
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request?.eligible).toEqual(item.informationChoice!.eligibleRoles);
  request!.complete([request!.eligible[0]!]);
  expect(send).toHaveBeenLastCalledWith({ type: 'selectInformation', actionId: item.id, key: 'role', id: item.informationChoice!.eligibleRoles[0] });
});

it('requires selecting the sole pre-deal red-herring candidate before submission', () => {
 const item={...targetAction(),targetCount:1,eligiblePlayers:['s2'],decision:{...targetAction().decision!,kind:'storyteller' as const,ownerSeat:undefined,min:1,max:1,candidates:[2],prompt:'选择干扰项'}};
 let request:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);
 render(<ActionCard action={item} snapshot={snapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);
 expect((screen.getByRole('button',{name:'确认行动'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择 1 名玩家'}));expect(request?.eligible).toEqual(['s2']);expect(send).not.toHaveBeenCalled();
 act(()=>request!.complete(['s2']));
 expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认行动'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'submitAction',actionId:item.id,ids:['s2']});
});

it('renders delivered zero, false and a single role without losing falsy information', () => {
  render(<ReceivedNightInformation seats={snapshot().seats} information={[
    { id: 'identity', channel: 'setup', messageType: 'identity', sourceRoleId: '', round: 1, playerIds: [], roleId: 'Empath', text: '你的角色是共情者，阵营为善良。' },
    { id: 'a', channel: 'ability', messageType: 'evilNeighborCount', sourceRoleId: 'Empath', round: 1, playerIds: [], value: 0, text: '邪恶邻居数量：0。' },
    { id: 'b', channel: 'ability', messageType: 'demonAmongTwo', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '否，没有被视为恶魔的玩家。' },
    { id: 'c', channel: 'ability', messageType: 'executedRole', sourceRoleId: 'Undertaker', round: 2, playerIds: [], roleId: 'Empath', text: '今天死于处决的角色是共情者。' },
  ]} />);
  expect(screen.getByText('0')).toBeTruthy(); expect(screen.getByText('无')).toBeTruthy();
  expect([...document.querySelectorAll('.information-card__label')].map(label => label.textContent)).toContain('共情者');
  expect(screen.queryByText('你的角色是共情者，阵营为善良。')).toBeNull();
  expect(screen.queryByText('邪恶邻居数量：0。')).toBeNull();
  expect(screen.queryByText('否，没有被视为恶魔的玩家。')).toBeNull();
  expect(screen.getByText('今天死于处决的角色是共情者。')).toBeTruthy();
});

it('renders historical cards with actual zero/false values and no revealed target identity substitution', () => {
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'chef', channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 0 } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability', actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } }, { day: 2, phase: 'day' }),
  ];
  const seats = playerSnapshot().seats.map(seat => ({ ...seat, id: String(seat.number), revealedRole: 'Imp' }));
  render(<ReceivedNightInformation information={ownInformationEntries(entries, 1).map(entry => informationReceipt(entry, 'game:revealed'))} seats={seats} />);
  expect(screen.getByText('0', { selector: '.information-token' })).toBeTruthy();
  expect(screen.getByText('无', { selector: '.information-token' })).toBeTruthy();
  expect([...document.querySelectorAll('p.muted')].map(label => label.textContent)).toContain('第 1 夜 · 厨师');
  expect([...document.querySelectorAll('p.muted')].map(label => label.textContent)).toContain('第 2 天 · 占卜师');
  expect(document.querySelectorAll('.role-icon')).toHaveLength(0);
  expect(journalPhase(entries[1]!)).toBe('第 2 天');
});

it.each([
  { messageType: 'evilNeighborPairs', sourceRoleId: 'Chef', value: 0, playerIds: [], text: '相邻邪恶玩家有 0 对。', tokens: 1 },
  { messageType: 'evilNeighborCount', sourceRoleId: 'Empath', value: 2, playerIds: [], text: '相邻存活玩家中有 2 名邪恶玩家。', tokens: 1, showText: false },
  { messageType: 'demonAmongTwo', sourceRoleId: 'Fortuneteller', value: false, playerIds: ['s2', 's3'], text: '2号与3号中没有恶魔。', tokens: 3, showText: false },
  { messageType: 'twoPlayersOneRole', sourceRoleId: 'Washerwoman', roleId: 'Empath', playerIds: ['s2', 's3'], text: '2号与3号中有一人是共情者。', tokens: 3 },
  { messageType: 'playerRole', sourceRoleId: 'Ravenkeeper', roleId: 'Imp', playerIds: ['s2'], text: '2号的角色是小恶魔。', tokens: 2 },
  { messageType: 'executedRole', sourceRoleId: 'Undertaker', roleId: 'Empath', playerIds: ['s2'], text: '今天死于处决的2号是共情者。', tokens: 2 },
  { messageType: 'noTownsfolk', sourceRoleId: 'Washerwoman', empty: true, playerIds: [], text: '没有可告知的镇民。', tokens: 0 },
  { messageType: 'noOutsiders', sourceRoleId: 'Librarian', empty: true, playerIds: [], text: '没有外来者在场。', tokens: 0 },
  { messageType: 'noMinions', sourceRoleId: 'Investigator', empty: true, playerIds: [], text: '没有可告知的爪牙。', tokens: 0 },
  { messageType: 'noExecutionToday', sourceRoleId: 'Undertaker', empty: true, playerIds: [], text: '今天没有玩家死于处决。', tokens: 0 },
] satisfies Array<Partial<import('../../src/features/game/night/types').NightInformation> & { tokens: number; text: string; playerIds: string[]; showText?: boolean }>)('renders $messageType tokens and expected description in one information card', ({ tokens, showText = true, ...info }) => {
  const seats = snapshot().seats.map(seat => ({ ...seat, revealedRole: 'Imp' }));
  render(<ReceivedNightInformation seats={seats} information={[{
    id: 'receipt', channel: 'ability', round: 1, ...info,
  }]} />);
  const card = screen.getByRole('region', { name: '收到的信息' }).querySelector('.information-card');
  expect(card).not.toBeNull();
  expect(card?.querySelectorAll('.information-token')).toHaveLength(tokens);
  expect(card?.querySelectorAll('[role="listitem"]')).toHaveLength(tokens);
  if (info.playerIds.length) expect(card?.querySelectorAll('.seat-avatar-default')).toHaveLength(info.playerIds.length);
  if (info.messageType === 'demonAmongTwo') expect(within(card as HTMLElement).getByText('无')).toBeTruthy();
  if (showText) expect(within(card as HTMLElement).getAllByText(info.text)).toHaveLength(1);
  else {
    expect(screen.queryByText(info.text)).toBeNull();
    expect(card?.querySelector('.information-card__description')).toBeNull();
  }
});

it('shows evil seat portraits, names and recognition types in a card', () => {
  const seats = snapshot().seats.map(seat => ({ ...seat, revealedRole: seat.number === 7 ? 'Imp' : seat.number === 6 ? 'Poisoner' : undefined }));
  render(<ReceivedNightInformation seats={seats} information={[{
    id: 'evil', channel: 'setup', messageType: 'evilRecognition', sourceRoleId: 'Imp', sourceLabel: '邪恶互认', round: 1,
    playerIds: [], recognition: { demonId: 's7', minionIds: ['s6'] },
    roleIds: ['Chef', 'Empath', 'Monk'], text: '恶魔：玩家7；爪牙：玩家6。',
  }]} />);
  const card = screen.getByRole('region', { name: '邪恶互认' });
  const members = within(card).getAllByRole('listitem');
  expect(members).toHaveLength(2);
  expect(within(members[0]!).getByText('玩家7')).toBeTruthy();
  expect(within(members[0]!).getByText('恶魔')).toBeTruthy();
  expect(members[0]!.querySelector('.game-seat .seat-avatar-default')).toBeTruthy();
  expect(within(members[1]!).getByText('玩家6')).toBeTruthy();
  expect(within(members[1]!).getByText('爪牙')).toBeTruthy();
  expect(within(card).queryByText('小恶魔')).toBeNull();
  expect(within(card).queryByText('投毒者')).toBeNull();
  expect(screen.getByRole('region', { name: '告知角色' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '伪装角色' })).toBeNull();
  expect(screen.queryByText('恶魔：玩家7；爪牙：玩家6。')).toBeNull();
});

it.each([{ roleIds: ['Chef'] }, { roleIds: ['Chef', 'Empath'] }, { roleIds: ['Chef', 'Empath', 'Monk'] }])('shows bluff roles in the shared information card: $roleIds', ({ roleIds }) => {
  render(<ReceivedNightInformation seats={snapshot().seats} information={[{
    id: 'bluffs', channel: 'setup', messageType: 'demonBluffs', sourceRoleId: 'Imp', sourceLabel: '恶魔伪装',
    round: 1, playerIds: [], roleIds, text: '恶魔伪装信息原文。',
  }]} />);
  const card = screen.getByRole('region', { name: '恶魔伪装' });
  expect(screen.getByText('第 1 夜 · 恶魔伪装')).toBeTruthy();
  expect(screen.queryByRole('heading', { level: 4 })).toBeNull();
  const items = within(card).getAllByRole('listitem');
  expect(items).toHaveLength(roleIds.length);
  expect(within(card).getByText('厨师')).toBeTruthy();
  expect(items[0]!.querySelector('.game-seat img')?.getAttribute('src')).toBe('/char-avatar/Chef.webp');
  expect(screen.queryByText('恶魔伪装信息原文。')).toBeNull();
});

it('holds completed bluff picks until the action is submitted', () => {
  const send = vi.fn(() => true);
  let selection: Parameters<BeginSelection>[0] | undefined;
  const item: NightAction = {
    ...pairAction(), roleId: '__bluffs', mode: 'M7', stage: 'choose', canAnswer: true,
    eligibleRoles: ['Chef', 'Empath', 'Monk'], roleTargets: [], informationChoice: undefined, decision: { ...pairAction().decision!, type: 'bluffs', min: 3, max: 3 },
  };
  render(<ActionCard action={item} snapshot={snapshot()} host begin={request => { selection = request; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择 3 个角色' }));
  expect(send).not.toHaveBeenCalled();
  act(() => selection!.complete(['Chef', 'Empath', 'Monk']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: item.id, roleIds: ['Chef', 'Empath', 'Monk'] });
  expect(screen.queryByRole('button', { name: '确认发送' })).toBeNull();
});

it('shows pending bluff roles and restores them for reselection after a failed send', () => {
  const send = vi.fn(() => true);
  let selection: Parameters<BeginSelection>[0] | undefined;
  const item: NightAction = {
    ...pairAction(), roleId: '__bluffs', mode: 'M7', stage: 'decision', canAnswer: false,
    eligibleRoles: ['Chef', 'Empath', 'Monk'], roleTargets: ['Chef', 'Empath', 'Monk'], informationChoice: undefined,
    decision: { ...pairAction().decision!, type: 'bluffs', canAnswer: true, min: 3, max: 3 },
  };
  const props = { snapshot: snapshot(), host: true, begin: (request: Parameters<BeginSelection>[0]) => { selection = request; }, send, now: 0 };
  const { rerender } = render(<ActionCard {...props} action={item} />);
  expect(within(screen.getByRole('region', { name: '恶魔伪装' })).getAllByRole('listitem')).toHaveLength(3);
  expect(screen.getByRole('status').textContent).toMatch(/正在提交/);
  expect(screen.queryByRole('button', { name: '确认发送' })).toBeNull();
  rerender(<ActionCard {...props} snapshot={{ ...props.snapshot, network: { ...props.snapshot.network, error: '发送失败' } }} action={{ ...item, canAnswer: true }} />);
  const picker = screen.getByRole('button', { name: '选择 3 个角色', description: /厨师.*共情者.*僧侣/ });
  expect((picker as HTMLButtonElement).disabled).toBe(false);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(picker);
  act(() => selection!.complete(['Chef', 'Empath', 'Monk']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: item.id, roleIds: ['Chef', 'Empath', 'Monk'] });
});
