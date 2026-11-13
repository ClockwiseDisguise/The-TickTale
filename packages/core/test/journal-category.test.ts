import {expect,it} from 'vitest';
import {journalCategory} from '../src/journal/index.js';
it('classifies every event family without extension fallbacks',()=>{
 expect(journalCategory({type:'game.started'})).toBe('process');
 expect(journalCategory({type:'nomination.made',nominator:1,nominee:2})).toBe('publicAction');
 expect(journalCategory({type:'life.announced',seat:1,alive:false})).toBe('state');
 expect(journalCategory({type:'information.received',recipientSeat:1,channel:'ability',actualMessage:{type:'noMinions'}})).toBe('ability');
 expect(journalCategory({type:'setup.applied',role:'drunk',abilityKey:'disguise',rule:'disguise',selectedRole:'chef'})).toBe('ruling');
});
