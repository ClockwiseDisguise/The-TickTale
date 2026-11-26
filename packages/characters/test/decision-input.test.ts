import { expect, it } from 'vitest';
import { parseTypedDecisionInput, typedDecisionInputHint } from '../scripts/decision-input.js';
it('terminal Sects & Violets forms provide typed answers without raw JSON', () => {
 const boolean={type:'freeform',form:{type:'booleanRuling' as const,yesLabel:'允许击杀',noLabel:'阻止击杀'}};
 expect(parseTypedDecisionInput(boolean,'no')).toBe(false);
 expect(typedDecisionInputHint(boolean)).toContain('允许击杀');
 const choice = { type: 'demonVoted' as const, yes: false };
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'information',shape:'choice',editable:true,targets:[],value:choice,choices:[choice]}},'1')).toEqual(choice);
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'dreamerInformation',targetSeat:2,goodRoles:['monk'],evilRoles:['imp'],pairs:[{goodRole:'monk',evilRole:'imp'}]}},'monk imp')).toEqual({type:'dreamerRoles',player:{seat:2},goodRole:'monk',evilRole:'imp'});
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'artistInformation',question:'3号是恶魔吗？',answers:['yes','no']}},'yes')).toEqual({type:'artistAnswer',question:'3号是恶魔吗？',answer:'yes'});
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'savantInformation',truthPolicy:'oneTrue'}},'true|第一条|false|第二条')).toEqual({type:'savantStatements',statements:['第一条','第二条'],truths:[true,false]});
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'madness',player:{seat:2,alive:true},evidence:'公开否认角色'}},'no')).toEqual({execute:false});
});
it('terminal typed forms use ordinary confirmation/count/role/alternative input',()=>{
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'confirmation'}},'confirm')).toEqual({confirmed:true});
 const value={type:'evilNeighborCount',count:0};
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'information',shape:'number',field:'count',editable:false,targets:[],value,min:0,max:2}},'confirm')).toEqual(value);
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'information',shape:'number',field:'count',editable:true,targets:[],value,min:0,max:2}},'2')).toEqual({...value,count:2});
 expect(parseTypedDecisionInput({type:'freeform',form:{type:'information',shape:'boolean',field:'yes',editable:true,targets:[2,3],value:{type:'demonAmongTwo',players:[{seat:2,alive:true},{seat:3,alive:true}],yes:true}}},'no')).toMatchObject({yes:false,players:[{seat:2},{seat:3}]});
 expect(parseTypedDecisionInput({type:'registerPlayer',allowed:[{role:'imp',team:'demon'},{role:'empath',team:'townsfolk'}]},'2')).toEqual({role:'empath',team:'townsfolk'});
 expect(()=>parseTypedDecisionInput({type:'freeform',form:{type:'confirmation'}},'yes')).toThrow();
});

it('terminal storyteller sees the exact information and effect assessment before acknowledging',()=>{
 expect(typedDecisionInputHint({type:'freeform',form:{type:'information',shape:'number',field:'count',editable:false,targets:[],value:{type:'evilNeighborCount',count:0},min:0,max:2}})).toContain('evilNeighborCount');
 expect(typedDecisionInputHint({type:'freeform',form:{type:'confirmation'},reference:{action:'poison',targets:[2],protected:true,impaired:false}})).toContain('被动保护生效');
});
