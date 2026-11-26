// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { voteSnapshot, room } from '../fixtures/snapshots';
afterEach(cleanup);
it('keeps simulation ballots editable past the configured deadline and explains manual settlement', () => {
 const send = vi.fn(() => true);
 render(<VotingPanel snapshot={{ ...state(), manualProgression: true }} room={room} send={send} begin={() => {}} now={20000} />);
 expect(screen.queryByText('00:00')).toBeNull();
 expect(screen.getByText(/待办.*确认.*推进/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button', { name: '举手' }));
 expect(send).toHaveBeenCalledWith({ type: 'vote', yes: true, useDeadVote: false });
});
function state(){return {...voteSnapshot(),viewer:'player' as const,selfSeatId:'s1'};}
it.each(['chat', 'nominations', 'accepting', 'debate', 'execution', 'complete'] as const)('keeps ballot buttons out of the operation dock during %s', stage => {
 const snapshot = { ...state(), dayStage: stage, nomination: undefined };
 const send = vi.fn(() => true);
 render(<VotingPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={9000} />);
 for (const name of ['举手', '放下']) expect(screen.queryByRole('button', { name })).toBeNull();
 expect(send).not.toHaveBeenCalled();
});

it('starts nominations with a compact status and puts the optional rules behind the header button', () => {
  const snapshot = { ...state(), dayStage: 'nominations' as const, nomination: undefined, voteThreshold: 4 };
  render(<VotingPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={9000} />);
  const session = within(screen.getByRole('region', { name: '提名投票进程' }));
  expect(session.getByText('今日提名进度')).toBeTruthy();
  expect(session.getByText('待处决门槛')).toBeTruthy();
  expect(session.queryByText('提名者')).toBeNull();
  expect(session.queryByLabelText('本轮票数')).toBeNull();
  expect(session.getByRole('button', { name: '选择要提名的玩家' })).toBeTruthy();
  const rules = screen.getByRole('button', { name: '规则说明' });
  expect(rules.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('region', { name: '提名与投票规则' })).toBeNull();
  fireEvent.click(rules);
  expect(rules.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('region', { name: '提名与投票规则' }).textContent).toContain('死亡玩家整局仅有一张死亡票');
});
it('counts down from the supplied deadline without locally settling a vote',()=>{const snapshot=state();const send=vi.fn(()=>true);const props={snapshot,room,send,begin(){}};const view=render(<VotingPanel {...props} now={7000}/>);expect(screen.getByText('00:03')).toBeTruthy();view.rerender(<VotingPanel {...props} now={10000}/>);expect(send).not.toHaveBeenCalled();expect(snapshot.nomination!.cursor).toBe(0);expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);});
it('lets a future voter change hands without advancing the cursor',()=>{const snapshot={...state(),selfSeatId:'s3'};const send=vi.fn(()=>true);render(<VotingPanel snapshot={snapshot} room={room} send={send} begin={()=>{}} now={9000}/>);fireEvent.click(screen.getByRole('button',{name:'举手'}));fireEvent.click(screen.getByRole('button',{name:'放下'}));expect(send.mock.calls).toEqual([[{type:'vote',yes:true,useDeadVote:false}],[{type:'vote',yes:false}]]);expect(snapshot.nomination!.cursor).toBe(0);});
it('reopens living ballot controls for later nominations even after the player has nominated and voted today', () => {
 const snapshot = { ...state(), nominators: ['s1'], nominated: ['s7'], voteResults: [{ targetId: 's7', votes: 4 }],
  nomination: { ...state().nomination!, actorId: 's1', cursor: 1, votes: { s1: true } } };
 const props = { room, send: vi.fn(() => true), begin() {}, now: 9000 };
 const view = render(<VotingPanel {...props} snapshot={snapshot} />);
 expect((screen.getByRole('button', { name: '举手' }) as HTMLButtonElement).disabled).toBe(true);
 view.rerender(<VotingPanel {...props} snapshot={{ ...snapshot, nomination: {
  ...snapshot.nomination, actorId: 's3', targetId: 's6', cursor: 0, votes: {}, hands: {},
 } }} />);
 const raise = screen.getByRole('button', { name: '举手' }) as HTMLButtonElement;
 expect(raise.disabled).toBe(false);
 expect(raise.getAttribute('aria-pressed')).toBe('false');
 fireEvent.click(raise);
 expect(props.send).toHaveBeenLastCalledWith({ type: 'vote', yes: true, useDeadVote: false });
});
it('requires death-vote consent and withdraws the hand when consent is revoked',()=>{const snapshot=state();snapshot.seats[0]!.alive=false;const send=vi.fn(()=>true);const props={room,send,begin(){},now:9000};const view=render(<VotingPanel {...props} snapshot={snapshot}/>);expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'举手'}));expect(send).toHaveBeenLastCalledWith({type:'vote',yes:true,useDeadVote:true});view.rerender(<VotingPanel {...props} snapshot={{...snapshot,nomination:{...snapshot.nomination!,hands:{s1:{raised:true,useDeadVote:true}}}}}/>);fireEvent.click(screen.getByRole('checkbox'));expect(send).toHaveBeenLastCalledWith({type:'vote',yes:false});});
it('locks confirmed ballots and disconnected controls',()=>{const snapshot={...state(),nomination:{...state().nomination!,cursor:1,votes:{s1:false}}};const props={room,send:()=>true,begin(){},now:9000};const view=render(<VotingPanel {...props} snapshot={snapshot}/>);expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);view.rerender(<VotingPanel {...props} snapshot={{...state(),network:{...snapshot.network,connection:'disconnected'}}}/>);expect((screen.getByRole('button',{name:'放下'}) as HTMLButtonElement).disabled).toBe(true);});

it('uses the private Butler latch for raise controls and keeps lowering available',()=>{
 const snapshot={...state(),butlerVote:{master:'s2',unlocked:false}};
 const props={room,send:vi.fn(()=>true),begin(){},now:9000};
 const view=render(<VotingPanel {...props} snapshot={snapshot}/>);
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByRole('button',{name:'放下'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getByText(/等待宿主.*2号.*首次举手/)).toBeTruthy();
 // The master's visible hand stays down; reconnect still restores the server latch.
 view.rerender(<VotingPanel {...props} snapshot={{...snapshot,butlerVote:{master:'s2',unlocked:true}}}/>);
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(false);
 expect(screen.getByText(/宿主已举手，本轮已解锁/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'举手'}));
 expect(props.send).toHaveBeenLastCalledWith({type:'vote',yes:true,useDeadVote:false});
 view.rerender(<VotingPanel {...props} snapshot={{...snapshot,nomination:{...snapshot.nomination!,votes:{s1:false},cursor:1},butlerVote:{master:'s2',unlocked:true}}}/>);
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByText(/你的结果已确认/)).toBeTruthy();
});

it('explains a missing Butler choice and lets a dead Butler follow ordinary ghost consent',()=>{
 const snapshot={...state(),butlerVote:{master:null,unlocked:false}};
 const props={room,send:()=>true,begin(){},now:9000};
 const view=render(<VotingPanel {...props} snapshot={snapshot}/>);
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByText(/尚未选择宿主/)).toBeTruthy();
 view.rerender(<VotingPanel {...props} snapshot={{...snapshot,butlerVote:undefined,seats:snapshot.seats.map(seat=>seat.id==='s1'?{...seat,alive:false}:seat)}}/>);
 fireEvent.click(screen.getByRole('checkbox'));
 expect((screen.getByRole('button',{name:'举手'}) as HTMLButtonElement).disabled).toBe(false);
});
