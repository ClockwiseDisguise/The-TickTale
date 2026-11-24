import { describe, expect, it } from 'vitest';
import { createScriptedStoryteller } from '../support/scripted-storyteller.js';

describe('scripted storyteller', () => {
  it('matches questions before consuming a step and fails clearly when exhausted', async () => {
    const provider = createScriptedStoryteller({ steps: [{ type: 'chooseAlignment', answer: 'evil' }] });
    await expect(provider.decide({ type: 'chooseRole', prompt: '角色', candidates: [] })).rejects.toThrow();
    expect(await provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).toBe('evil');
    await expect(provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).rejects.toThrow();
  });
  it('uses the caller’s schema for every information decision', async () => {
    const provider = createScriptedStoryteller({ steps: [
      { type: 'freeform', answer: 'bad' },
      { type: 'freeform', answer: 1 },
    ] });
    await expect(provider.decide({ type: 'freeform', prompt: '信息', schema: { parse() { throw new Error('invalid'); } } })).rejects.toThrow('invalid');
    const question = { type: 'freeform' as const, prompt: '信息', schema: { parse(value: unknown) {
      if (typeof value !== 'number') throw new Error('expected count');
      return { type: 'empathCount', count: value };
    } } };
    expect(await provider.decide(question)).toEqual({ type: 'empathCount', count: 1 });
    await expect(provider.decide(question)).rejects.toThrow('exhausted');
  });
});

it('matches exact typed freeform forms before consuming a scripted confirmation',async()=>{
 const provider=createScriptedStoryteller({steps:[{type:'freeform',form:'confirmation',answer:{confirmed:true}}]});
 await expect(provider.decide({type:'freeform',prompt:'different information',form:{type:'information',shape:'none',targets:[],editable:false,value:{type:'noExecutionToday'}},schema:{parse:value=>value}})).rejects.toThrow('mismatch');
 await expect(provider.decide({type:'freeform',prompt:'confirm',form:{type:'confirmation'},schema:{parse:value=>value}})).resolves.toEqual({confirmed:true});
});
