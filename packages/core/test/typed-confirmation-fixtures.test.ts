import { expect, it } from 'vitest';
import { createStubDecisionGateway, createStubStoryteller } from '../src/testing/index.js';
const confirmation = {type:'freeform' as const,prompt:'confirm',form:{type:'confirmation' as const},schema:{parse(value:unknown){if(JSON.stringify(value)!=='{"confirmed":true}')throw new Error('bad');return value;}}};
it('confirmation fixtures are explicitly opt-in and still use the actual parser',async()=>{
 const strict=createStubDecisionGateway();expect(()=>strict.open({kind:'storyteller',question:confirmation,parse:confirmation.schema.parse})).toThrow('exhausted');
 const automatic=createStubDecisionGateway([], {autoConfirm:true});
 await expect(automatic.open({kind:'storyteller',question:confirmation,parse:confirmation.schema.parse})).resolves.toEqual({confirmed:true});
 expect(()=>automatic.open({kind:'storyteller',question:confirmation,parse:()=>{throw new Error('sentinel');}})).toThrow('validation');
});
it('storyteller fixture confirms exact healthy information without consuming scripted answers',async()=>{
 const storyteller=createStubStoryteller({autoConfirm:true,answers:[7]});
 const form={type:'information' as const,shape:'number' as const,field:'count' as const,min:0,max:2,editable:false,targets:[],value:{type:'evilNeighborCount',count:0}};
 await expect(storyteller.decide({type:'freeform',prompt:'info',form,schema:{parse:value=>value}})).resolves.toEqual(form.value);
 await expect(storyteller.decide({type:'freeform',prompt:'other',schema:{parse:value=>value}})).resolves.toBe(7);
});
