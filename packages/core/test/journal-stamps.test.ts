import {describe,it,expect} from 'vitest';
import {recordGameEvent,revealJournal} from '../src/journal/index.js';
import {testState} from './night-test-kit.js';
describe('journal stamps',()=>{
 it('keeps sequential identity and historical phase/day snapshots',()=>{
 const state=testState('day',1);
 const first=recordGameEvent(state,{audience:{kind:'public'},event:{type:'game.started'}});
 state.phase='night';
 const second=recordGameEvent(state,{audience:{kind:'public'},event:{type:'phase.changed',phase:'night'}});
 state.dayNumber=2;state.phase='day';
 const third=recordGameEvent(state,{audience:{kind:'public'},event:{type:'phase.changed',phase:'day'}});
 expect([first,second,third].map(e=>[e.seq,e.day,e.phase])).toEqual([[1,1,'day'],[2,1,'night'],[3,2,'day']]);
 });
 it('reveals the existing journal without replacing or changing facts',()=>{
 const state=testState('night',0);const journal=state.journal;
 const entry=recordGameEvent(state,{audience:{kind:'public'},event:{type:'game.started'}});
 revealJournal(journal);expect(journal.revealed).toBe(true);expect(journal.entries).toEqual([entry]);expect(state.journal).toBe(journal);
 });
});
