// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DirectTargetAction } from '../src/features/game/night/DirectTargetAction';
import { ReceivedNightInformation } from '../src/features/game/night/NightInformation';
import { hostSnapshot, playerSnapshot, targetAction } from './fixtures/snapshots';
import type { BeginSelection } from '../src/features/game/StaticPanels';
afterEach(cleanup);
it.each(['Monk','Butler','Poisoner'])('%s submits only the supplied target after explicit confirmation', roleId=>{
 let selection:Parameters<BeginSelection>[0]|undefined;const send=vi.fn(()=>true);const action={...targetAction(roleId),targetCount:1,eligiblePlayers:['s2']};
 render(<DirectTargetAction action={action} snapshot={playerSnapshot()} host={false} begin={value=>{selection=value;}} send={send} now={0}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));expect(selection?.eligible).toEqual(['s2']);act(()=>selection!.complete(['s2']));expect(send).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'提交选择'}));expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:action.id,ids:['s2'],roleIds:[]},'选择已提交');
});
it('retains a permitted target draft across unrelated snapshots',()=>{let selection:Parameters<BeginSelection>[0]|undefined;const action={...targetAction('Poisoner'),targetCount:1};const props={action,host:true,begin:(value:Parameters<BeginSelection>[0])=>{selection=value;},send:vi.fn(()=>true),now:0};const view=render(<DirectTargetAction {...props} snapshot={hostSnapshot()}/>);fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));act(()=>selection!.complete(['s2']));view.rerender(<DirectTargetAction {...props} snapshot={hostSnapshot({journal:[]})}/>);expect(screen.getByText('2号 · 玩家2')).toBeTruthy();});
it('renders supplied private recognition and three bluff tokens',()=>{render(<ReceivedNightInformation seats={hostSnapshot().seats} information={[{id:'receipt',sourceRoleId:'Imp',sourceLabel:'邪恶互认',round:1,playerIds:['s6'],roleIds:['Washerwoman','Librarian','Empath'],text:'爪牙：6号。'}]}/>);expect(screen.getByText(/邪恶互认/)).toBeTruthy();expect(screen.getByText('爪牙：6号。')).toBeTruthy();expect(document.querySelectorAll('.information-token .role-icon').length).toBeGreaterThanOrEqual(3);});
