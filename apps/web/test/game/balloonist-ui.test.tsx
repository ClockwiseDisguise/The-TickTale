// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { informationReceipt } from '../../src/features/game/journal/journalRendering';
import { InformationContent } from '../../src/features/game/night/NightInformation';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import type { BeginSelection } from '../../src/features/game/selection/types';

afterEach(cleanup);

it('lets the storyteller choose the Balloonist notification from the permitted seats',()=>{
  const action={...targetAction('Balloonist'),targetCount:1,eligiblePlayers:['s1','s3'],decision:{...targetAction().decision!,
    roleId:'balloonist',kind:'storyteller' as const,type:'choosePlayer' as const,ownerSeat:undefined,min:1,max:1,candidates:[1,3]}};
  let request!:Parameters<BeginSelection>[0];const send=vi.fn(()=>true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={value=>{request=value;}} send={send} now={0}/>);
  expect(screen.getByRole('heading',{name:'气球驾驶员'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'选择 1 名玩家'}));
  expect(request.eligible).toEqual(['s1','s3']);act(()=>request.complete(['s3']));
  fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
  expect(send).toHaveBeenCalledWith({type:'submitAction',actionId:action.id,ids:['s3']});
});

it('shows the Balloonist player token without disclosing their role or type', () => {
  const snapshot=playerSnapshot();snapshot.seats=snapshot.seats.map(seat=>({...seat,id:String(seat.number)}));
  snapshot.seats[1]!.alive=false;snapshot.seats[1]!.revealedRole='Imp';
  const event={type:'information.received' as const,recipientSeat:1,displayRole:'balloonist',channel:'ability' as const,actualMessage:{type:'balloonistPlayer' as const,player:{seat:2}}};
  const entry={...journalEntry(1,event),event};
  const receipt=informationReceipt(entry,'game:seat1',seat=>`${seat}号 玩家${seat}`);
  expect(receipt.playerIds).toEqual(['2']);expect(receipt.roleId).toBeUndefined();expect(receipt.roleIds).toBeUndefined();
  render(<InformationContent info={receipt} seats={snapshot.seats}/>);
  expect(screen.getByRole('list').textContent).toContain('玩家2');expect(screen.queryByText('小恶魔')).toBeNull();
  expect(receipt.text).toContain('2号 玩家2');expect(receipt.text).not.toMatch(/恶魔|爪牙|外来者|镇民/);
});
