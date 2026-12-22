// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GameId, RoomId } from '@ticktale/core';
import type { SnapshotDto } from '@ticktale/protocol';
import { mockResizeObserver } from '../fixtures/browser';
import { createGameSession } from '../../../../packages/room/src/game-session';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit';
import { nominateForTest } from '../../../../packages/room/test/day-test-helpers';
import { slayer, virgin, scarletWoman } from '../../../../packages/characters/src/index';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { networkSnapshot, room, hostSnapshot } from '../fixtures/snapshots';
const transport = vi.hoisted(() => ({receive: (_s: SnapshotDto) => {}, status: (_s: 'connected'|'disconnected') => {}, request: vi.fn()}));
vi.mock('../../src/shared/network', () => ({Connection: class { constructor(_r: string, receive: typeof transport.receive, status: typeof transport.status) { transport.receive=receive; transport.status=status; } request=transport.request; dispose() {} }}));
beforeEach(mockResizeObserver);
afterEach(() => {cleanup(); vi.restoreAllMocks();vi.unstubAllGlobals();});
it.each([false,true])('requires explicit ghost consent after real Slayer death and reconnect (recover=%s)', async recover => {
 const registry=createTestRegistry(); for(const role of [slayer,virgin,scarletWoman]) registry.register(role);
 const game=createGameSession({roomId:'100001' as RoomId,gameId:'consent-game' as GameId,registry,random:createTestRandom(),now:()=>clock});
 const roles=['slayer','virgin','monk','scarlet-woman','imp'];
 const st={kind:'storyteller'} as const;
 let clock=0;
 let adapter: ReturnType<typeof createRemoteAdapter> | undefined;
 try {
 await game.start({gameId:game.gameId,script:{roles,minPlayers:5,maxPlayers:5},seats:roles.map((role,i)=>({seat:i+1,role})),options:{spectatorVisibility:'public'}});
 await game.dispatch({type:'enterNight'},st); await game.dispatch({type:'enterDay'},st);
 await game.dispatch({type:'nominations'},st); await nominateForTest(game,{type:'nominate',nominee:3},{kind:'player',seat:1});
 const ballot=game.dispatch({type:'startVote'},st); void ballot.catch(()=>{});
 await expect.poll(()=>game.snapshot(st).voting?.order.length).toBe(5);
 const vote=game.snapshot(st).voting!; game.setVote(5,vote.id,true,false);
 const hit=game.interruptDeclaration({type:'publicClaim',claim:{type:'slayer',target:5,intentId:'unsealed-death'}},{kind:'player',seat:1});
 await expect.poll(()=>game.snapshot(st).pendingDeclarationReview?.id).toBe('unsealed-death');
 await game.dispatch({type:'reviewDeclaration',id:'unsealed-death',actor:1,day:1,allow:true},st);
 await expect.poll(()=>game.snapshot(st).declarationPresentation?.stage).toBe('revealing');
 clock=game.snapshot(st).declarationPresentation!.revealAt;game.tick();
 await hit;
 transport.request.mockImplementation((request: import('@ticktale/protocol').ClientRequest) => Promise.resolve(
  request.type === 'session.journal' ? game.journalPage({kind:'player',seat:5},{...request.payload,limit:500}) : {accepted:true}
 ));
 const entry={...room,viewer:'player' as const,profile:{...room.profile,id:'p5'}};
 const dto=()=>({...networkSnapshot(),game:mapGameSnapshot(game.snapshot({kind:'player',seat:5}))});
 adapter=createRemoteAdapter(entry); adapter.subscribe(()=>{}); transport.status('connected');transport.receive(dto());
 expect(adapter.getSnapshot().nomination?.hands?.['5']?.useDeadVote).toBe(false);
 adapter.dispose?.(); adapter=createRemoteAdapter(entry); adapter.subscribe(()=>{});transport.status('connected');transport.receive(dto());
 const send=vi.fn((command: import('../../src/features/game/model').Command)=>{game.setVote(5,vote.id,command.type==='vote'&&command.yes===true,command.type==='vote'&&command.useDeadVote===true);return true;});
 const props={snapshot:adapter.getSnapshot(),room:entry,send,begin(){},now:0};
 const ui=render(<VotingPanel {...props}/>);
 expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);
 if (!recover) {
  for(let i=0;i<5;i++) game.advanceVote(vote.id);
  expect(await ballot).toMatchObject({nomination:{votes:0,threshold:3}});
  expect(game.state.players[4]!.votes).toBe(1);return;
 }
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'举手'}));
 expect(send).toHaveBeenCalledWith({type:'vote',yes:true,useDeadVote:true});
 transport.receive(dto());ui.rerender(<VotingPanel {...props} snapshot={adapter.getSnapshot()}/>);
 expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
 for(let i=0;i<5;i++) game.advanceVote(vote.id);expect(await ballot).toMatchObject({nomination:{votes:1,threshold:3}});
 expect(game.state.dayState.nominations[0]).toMatchObject({votes:1});expect(game.state.players[4]!.votes).toBe(0);
 } finally {adapter?.dispose?.();game.close();}
});
it('distinguishes connected pause, disconnected stale time and resumed countdown on both day clocks', () => {
 const snapshot=hostSnapshot({phase:'day',dayStage:'chat',paused:true,deadline:10000,pendingDeclaration:{actor:1,ability:'slayer',target:2,intentId:'fake-claim'}});
 const view=(s: typeof snapshot)=><><SeatRing snapshot={s} selection={null} onChoose={()=>{}} onSeat={()=>{}} onManage={()=>{}} now={0}/><VotingPanel snapshot={s} room={room} send={()=>true} begin={()=>{}} now={0}/></>;
 const ui=render(view(snapshot));expect(screen.getByText('已暂停，等待声明裁定')).toBeTruthy();expect(screen.getByText('对局暂停 · 等待声明裁定')).toBeTruthy();
 ui.rerender(view({...snapshot,network:{...snapshot.network,connection:'disconnected'}}));expect(screen.getByText('连接中断，等待同步')).toBeTruthy();expect(screen.getByText('连接中断，正在重连。')).toBeTruthy();
 ui.rerender(view({...snapshot,paused:false}));expect(screen.getAllByText('00:10')).toHaveLength(2);
});
