// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { NominationDisplay } from '../../src/features/game/day/NominationDisplay';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { hostSnapshot, playerSnapshot, voteSnapshot, room } from '../fixtures/snapshots';
import type { BeginSelection } from '../../src/features/game/selection/types';
beforeEach(()=>vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const ringProps={selection:null,onChoose(){},onSeat(){},onManage(){},now:1000};
it('allows a fourth eligible nomination with five living players after three completed votes',()=>{
 const snapshot=playerSnapshot({phase:'day',dayStage:'nominations',selfSeatId:'s4',seats:playerSnapshot().seats.slice(0,5),voteThreshold:3,
  nominators:['s1','s2','s3'],nominated:['s1','s2','s3'],voteResults:[{targetId:'s1',votes:2},{targetId:'s2',votes:3},{targetId:'s3',votes:3}]});
 const send=vi.fn(()=>true);let selection:Parameters<BeginSelection>[0]|undefined;
 render(<VotingPanel snapshot={snapshot} room={room} now={1000} begin={value=>{selection=value;}} send={send}/>);
 const nominate=screen.getByRole('button',{name:'发起提名'}) as HTMLButtonElement;
 expect(nominate.disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'选择要提名的玩家'}));
 expect(selection).toMatchObject({kind:'players',eligible:['s4','s5']});
 act(()=>selection!.complete(['s4']));
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(nominate);
 expect(send).toHaveBeenCalledWith({type:'nominate',id:'s4'});
 expect(screen.getByLabelText('当前提名次数').textContent).toBe('第 3 次');
 expect(screen.getByLabelText('总提名次数').textContent).toBe('5 次');
 expect(screen.queryByText(/今日提名次数已用完/)).toBeNull();
 expect(screen.getByText('待处决最低票数').parentElement?.textContent).toBe('待处决最低票数3 票');
 const history=screen.getByRole('region',{name:'今日投票记录'});
 expect(history.querySelectorAll('small')[0]?.textContent).toBe('非唯一最高票');
 expect(history.querySelectorAll('small')[2]?.textContent).toBe('票数不足');
});
it.each([
 { name: 'an active nomination', snapshot: voteSnapshot(), current: 1, total: 7 },
 { name: 'an active nomination already present in the history', snapshot: voteSnapshot({ nominators: ['s2'], nominated: ['s7'] }), current: 1, total: 7 },
 { name: 'a dead player who already nominated', snapshot: playerSnapshot({ phase: 'day', dayStage: 'nominations', nominators: ['s1'], nominated: ['s2'], seats: playerSnapshot().seats.map(seat => ({ ...seat, alive: seat.id !== 's1' })) }), current: 1, total: 7 },
 { name: 'a dead player with an unused nomination', snapshot: playerSnapshot({ phase: 'day', dayStage: 'nominations', nominators: ['s1'], nominated: ['s2'], seats: playerSnapshot().seats.map(seat => ({ ...seat, alive: seat.id !== 's3' })) }), current: 1, total: 6 },
 { name: 'a new day', snapshot: playerSnapshot({ phase: 'day', dayStage: 'chat', round: 2 }), current: 0, total: 7 },
])('shows the daily total rather than remaining rounds for $name', ({ snapshot, current, total }) => {
 render(<VotingPanel snapshot={snapshot} room={room} now={1000} begin={() => {}} send={() => true} />);
 expect(screen.getByLabelText('当前提名次数').textContent).toBe(`第 ${current} 次`);
 expect(screen.getByLabelText('总提名次数').textContent).toBe(`${total} 次`);
});
it.each(['already nominated','dead','paused','disconnected'] as const)('keeps the nomination guard for %s',reason=>{
 const snapshot=playerSnapshot({phase:'day',dayStage:'nominations'});
 if(reason==='already nominated') snapshot.nominators=['s1'];
 if(reason==='dead') snapshot.seats[0]!.alive=false;
 if(reason==='paused') snapshot.paused=true;
 if(reason==='disconnected') snapshot.network.connection='disconnected';
 render(<VotingPanel snapshot={snapshot} room={room} now={1000} begin={()=>{}} send={()=>true}/>);
 expect((screen.getByRole('button',{name:'发起提名'}) as HTMLButtonElement).disabled).toBe(true);
});
it('discards a nomination draft if the player was nominated while reviewing the choice', () => {
 const snapshot=playerSnapshot({phase:'day',dayStage:'nominations'});
 let selection!:Parameters<BeginSelection>[0]; const send=vi.fn(()=>true);
 const props={room,now:0,begin:(value:typeof selection)=>{selection=value;},send};
 const view=render(<VotingPanel {...props} snapshot={snapshot}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择要提名的玩家'}));
 act(()=>selection.complete(['s2']));
 view.rerender(<VotingPanel {...props} snapshot={{...snapshot,nominated:['s2']}}/>);
 const submit=screen.getByRole('button',{name:'发起提名'}) as HTMLButtonElement;
 expect(submit.disabled).toBe(true);
 fireEvent.click(submit);
 expect(send).not.toHaveBeenCalled();
});
it('submits the new sole nominee after the previous draft became ineligible', () => {
 const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations', nominated: ['s1','s4','s5','s6','s7'] });
 let selection!: Parameters<BeginSelection>[0]; const send=vi.fn(()=>true);
 const props={room,now:0,begin:(value:typeof selection)=>{selection=value;},send};
 const view=render(<VotingPanel {...props} snapshot={snapshot}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择要提名的玩家'}));
 act(()=>selection.complete(['s2']));
 view.rerender(<VotingPanel {...props} snapshot={{ ...snapshot, nominated: [...snapshot.nominated,'s2'] }}/>);
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'发起提名'}));
 expect(send).toHaveBeenCalledExactlyOnceWith({type:'nominate',id:'s3'});
});
it.each(['player','storyteller'] as const)('keeps public details in the sidebar and the table visual-only for %s',viewer=>{
 const initial={...voteSnapshot(),viewer};const props={room,now:1000,begin(){},send:()=>true};
 const {container,rerender}=render(<><SeatRing {...ringProps} snapshot={initial}/><VotingPanel {...props} snapshot={initial}/></>);
 const frame=screen.getByRole('region',{name:'提名投票进程'});expect(frame.textContent).toContain('7号');expect(container.querySelector('.nomination-display')!.textContent).toBe('');
 const next={...initial,nomination:{...initial.nomination!,cursor:2,votes:{s1:true,s2:false}}};rerender(<><SeatRing {...ringProps} snapshot={next}/><VotingPanel {...props} snapshot={next}/></>);
 expect(frame.textContent).toContain('1 票');expect(frame.textContent).toContain('3号');expect(screen.getByLabelText('已确认：举手')).toBeTruthy();expect(screen.getByLabelText('已确认：未举手')).toBeTruthy();expect(screen.getByRole('region',{name:'提名投票进程'})).toBe(frame);
});
it('rotates clockwise across seat one and clears at night',()=>{const initial=voteSnapshot();const view=render(<SeatRing {...ringProps} snapshot={initial}/>);const hand=view.container.querySelector<SVGElement>('.nomination-hand--target')!;const angle=parseFloat(hand.style.transform.slice(7));view.rerender(<SeatRing {...ringProps} snapshot={{...initial,nomination:{...initial.nomination!,cursor:1,votes:{s1:false}}}}/>);expect(parseFloat(hand.style.transform.slice(7))).toBeGreaterThan(angle);view.rerender(<SeatRing {...ringProps} snapshot={{...initial,phase:'night'}}/>);expect(view.container.querySelector('.nomination-display')).toBeNull();});
it('retains final tally and resets for an explicitly supplied new nomination',()=>{const final=voteSnapshot({dayStage:'nominations',nomination:undefined,voteResults:[{actorId:'s2',targetId:'s7',votes:4}],candidateId:'s7'});const props={room,now:1000,begin(){},send:()=>true};const view=render(<VotingPanel {...props} snapshot={final}/>);expect(screen.getByLabelText('上轮票数').textContent).toBe('4 票');view.rerender(<VotingPanel {...props} snapshot={voteSnapshot()}/>);expect(screen.getByLabelText('本轮票数').textContent).toBe('0 票');});
it('preserves confirmation before requesting backend execution and does not mutate seats',()=>{const snapshot=voteSnapshot({dayStage:'execution',nomination:undefined,candidateId:'s7'});let approve:(()=>void)|undefined;const send=vi.fn(()=>true);render(<VotingPanel snapshot={snapshot} room={room} now={1000} begin={()=>{}} send={send} confirm={(_t,_b,fn)=>{approve=fn;}}/>);fireEvent.click(screen.getByRole('button',{name:'结算处决'}));expect(send).not.toHaveBeenCalled();approve!();expect(send).toHaveBeenCalledWith({type:'execute'});expect(snapshot.seats[6]!.alive).toBe(true);});
it('gives the storyteller phase controls without a player ballot',()=>{const send=vi.fn(()=>true);render(<VotingPanel snapshot={hostSnapshot({phase:'day',dayStage:'debate'})} room={room} now={1000} begin={()=>{}} send={send}/>);expect(screen.queryByRole('button',{name:'举手'})).toBeNull();fireEvent.click(screen.getByRole('button',{name:'结束对话，进入投票'}));expect(send).toHaveBeenCalledWith({type:'startVote'});});
it.each([
  { radius: 100, seatSize: 60, tipY: -76 },
  { radius: 70, seatSize: 24, tipY: -60.4 },
])('stops the long tip just inside the portrait edge for $seatSize px seats', ({ radius, seatSize, tipY }) => {
  const snapshot = voteSnapshot();
  snapshot.seats = snapshot.seats.slice(0, 4);
  snapshot.nomination = { actorId: 's2', targetId: 's1', order: [], cursor: 0, votes: {} };
  const layout = {
    width: 300, height: 300, seatSize, labelWidth: 60, labelHeight: 28, nameFont: 12, roleFont: 12, dense: false,
    positions: [{ x: 150, y: 150 - radius }, { x: 150 + radius, y: 150 }, { x: 150, y: 150 + radius }, { x: 150 - radius, y: 150 }].map(point => ({ ...point, labelX: 0, labelY: 0 })),
  };
  const { container } = render(<NominationDisplay snapshot={snapshot} layout={layout} />);
  const hand = container.querySelector('.nomination-hand--target image')!;
  // The official long PNG's visible tip is y=4 on its 832px canvas.
  const renderedTip = Number(hand.getAttribute('y')) + Number(hand.getAttribute('height')) * 4 / 832;
  expect(renderedTip).toBeCloseTo(tipY);
  expect(-renderedTip).toBeLessThan(radius);
  const short = container.querySelector('.nomination-hand--actor image')!;
  const shortTip = Number(short.getAttribute('y')) + Number(short.getAttribute('height')) * 92 / 832;
  expect(shortTip / renderedTip).toBeCloseTo(.76);
  expect(Number(hand.getAttribute('y')) + Number(hand.getAttribute('height')) / 2).toBeCloseTo(0);
  expect(Number(short.getAttribute('y')) + Number(short.getAttribute('height')) / 2).toBeCloseTo(0);
});
