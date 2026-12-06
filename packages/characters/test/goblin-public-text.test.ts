import { expect, it } from 'vitest';
import { recordGameEvent } from '@ticktale/core';
import { testState } from '../../core/test/night-test-kit.js';
import { renderJournalEntry } from '../src/journal-text.js';

it.each([undefined,'随附文字不能撤回已经提交的技能声明'])('renders the explicit public Goblin declaration unambiguously: %s', text => {
  const state=testState('day',1);
  recordGameEvent(state,{audience:{kind:'public'},event:{type:'public.claim',seat:2,
    claim:{type:'custom',tag:'goblin',...(text===undefined?{}:{text})}}});
  expect(renderJournalEntry(state.journal.entries[0]!)).toContain('公开宣称自己是哥布林');
});
