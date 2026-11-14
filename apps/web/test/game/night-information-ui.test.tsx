// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { playerSnapshot, pairAction, targetAction } from '../fixtures/snapshots';
import { ReceivedNightInformation } from '../../src/features/game/night/NightInformation';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { Command, NightAction } from '../../src/features/game/model';
import { gameInformationSchema, type GameInformation } from '@ticktale/core';

afterEach(() => { cleanup(); sessionStorage.clear(); });
const snapshot = playerSnapshot;
function action(roleId:string):NightAction {return {...pairAction(),roleId};}

it.each(['Librarian', 'Investigator'])('%s offers the supplied three-slot flow', roleId => {
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  const item: NightAction = { ...action(roleId), informationChoice: { players: [null, null], roleId: null, eligiblePlayers: [['s2'], ['s4']], eligibleRoles: roleId === 'Librarian' ? ['Saint'] : ['Poisoner'], ready: false } };
  render(<ActionCard action={item} snapshot={snapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '选择第二名玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s4'] });
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request?.eligible).toEqual(item.informationChoice!.eligibleRoles);
  request!.complete([request!.eligible[0]!]);
  expect(send).toHaveBeenLastCalledWith({ type: 'selectInformation', actionId: item.id, key: 'role', id: item.informationChoice!.eligibleRoles[0] });
});

it('uses the supplied pre-deal red-herring candidate and requires explicit confirmation', () => {
 const item={...targetAction(),targetCount:1,eligiblePlayers:['s2'],decision:{...targetAction().decision!,kind:'storyteller' as const,ownerSeat:undefined,min:1,max:1,candidates:[2],prompt:'选择干扰项'}};
 let request:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);
 render(<ActionCard action={item} snapshot={snapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);
 expect((screen.getByRole('button',{name:'确认选择'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择 1 名玩家'}));expect(request?.eligible).toEqual(['s2']);expect(send).not.toHaveBeenCalled();
});

it('renders delivered zero, false and a single role without losing falsy information', () => {
  render(<ReceivedNightInformation seats={snapshot().seats} information={[
    { id: 'a', channel: 'ability', messageType: 'evilNeighborCount', sourceRoleId: 'Empath', round: 1, playerIds: [], value: 0, text: '邪恶邻居数量：0。' },
    { id: 'b', channel: 'ability', messageType: 'demonAmongTwo', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '否，没有被视为恶魔的玩家。' },
    { id: 'c', channel: 'ability', messageType: 'executedRole', sourceRoleId: 'Undertaker', round: 2, playerIds: [], roleId: 'Empath', text: '今天死于处决的角色是共情者。' },
  ]} />);
  expect(screen.getByText('0')).toBeTruthy(); expect(screen.getByText('否')).toBeTruthy(); expect(screen.getByText('共情者')).toBeTruthy();
});

it('groups evil players separately from bluff roles in a single receipt', () => {
  render(<ReceivedNightInformation seats={snapshot().seats} information={[{
    id: 'evil', channel: 'setup', messageType: 'evilRecognition', sourceRoleId: 'Imp', sourceLabel: '邪恶互认', round: 1,
    playerIds: [], recognition: { demonId: 's7', minionIds: ['s6'] },
    roleIds: ['Chef', 'Empath', 'Monk'], text: '恶魔：玩家7；爪牙：玩家6。',
  }]} />);
  expect(screen.getByRole('region', { name: '恶魔' }).textContent).toContain('7号');
  expect(screen.getByRole('region', { name: '爪牙' }).textContent).toContain('6号');
  expect(screen.getByRole('heading', { name: '伪装角色' })).toBeTruthy();
  expect(screen.queryByText('恶魔：玩家7；爪牙：玩家6。')).toBeNull();
});

it.each<{role:string;truth:GameInformation;value:number|boolean}>([{role:'Empath',truth:{type:'evilNeighborCount',count:0},value:0},{role:'Fortuneteller',truth:{type:'demonAmongTwo',players:[{seat:2},{seat:3}],yes:false},value:false}])('requires explicit confirmation of $role zero/false answers',({role,truth,value})=>{
 const item:NightAction={...targetAction(role),stage:'decision',decision:{...targetAction(role).decision!,type:'freeform',kind:'storyteller',reference:{truth}}};const send=vi.fn((_command:Command)=>true);
 render(<ActionCard action={item} snapshot={snapshot()} host begin={()=>{}} send={send} now={0}/>);
 const submit=screen.getByRole('button',{name:'发送信息'}) as HTMLButtonElement;expect(submit.disabled).toBe(true);expect(send).not.toHaveBeenCalled();
 if(typeof value==='number')fireEvent.change(screen.getByLabelText('告知数量'),{target:{value:'0'}});else fireEvent.click(screen.getByRole('button',{name:'否'}));
 fireEvent.click(submit);expect(send).toHaveBeenCalledWith({type:'answer',actionId:item.id,answer:truth});
 expect(gameInformationSchema.parse(send.mock.calls[0]![0].answer)).toEqual(truth);
});
