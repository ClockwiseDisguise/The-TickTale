import {expect,it} from 'vitest';
import {journalEntriesFor,recordGameEvent} from '../src/journal/index.js';
import {testState} from './night-test-kit.js';
it('makes ordinary projections identical despite hidden facts and raw action counters',()=>{
 const left=testState('night',0);const right=testState('night',0);
 recordGameEvent(right,{audience:{kind:'truth'},actionId:'hidden-a1',event:{type:'action.started',abilityKey:'kill',role:'imp',mode:'actual'}});
 for(const [game,actionId] of [[left,'a1'],[right,'a2']] as const) recordGameEvent(game,{audience:{kind:'seat',seat:2},actionId,event:{type:'information.received',recipientSeat:2,channel:'ability',actualMessage:{type:'noMinions'}}});
 expect(journalEntriesFor(left.journal,{kind:'player',seat:2})).toEqual(journalEntriesFor(right.journal,{kind:'player',seat:2}));
 expect(journalEntriesFor(right.journal,{kind:'player',seat:2},{afterSeq:1})).toEqual([]);
});
