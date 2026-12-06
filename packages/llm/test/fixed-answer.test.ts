import { describe, expect, it } from 'vitest';
import type { QuestionForm, StorytellerQuestion } from '@ticktale/core';
import { resolveFixedStorytellerAnswer } from '../src/storyteller/fixed-answer.js';

function question(form?: QuestionForm): StorytellerQuestion {
  return { type: 'freeform', prompt: 'not used for automatic resolution', schema: { parse: (value) => value }, ...(form ? { form } : {}) };
}

describe('fixed storyteller answers', () => {
  it('confirms actions and healthy grimoire grants with the existing gateway answer', () => {
    expect(resolveFixedStorytellerAnswer(question({ type: 'confirmation' }))).toEqual({ answer: { confirmed: true } });
    expect(resolveFixedStorytellerAnswer(question({ type: 'grimoire', editable: false, players: [], roles: [], perceivedRoles: [] }))).toEqual({ answer: { confirmed: true } });
  });

  it('acknowledges evil recognition with literal true', () => {
    expect(resolveFixedStorytellerAnswer(question({ type: 'recognition', audience: 'demon', demon: { seat: 8, alive: true }, minions: [{ seat: 7, alive: true }] }))).toEqual({ answer: true });
  });

  it('clones the complete locked information value even when its shape normally permits editing', () => {
    const value = { type: 'evilNeighborCount', count: 1, metadata: { seats: [1, 2] } };
    const result = resolveFixedStorytellerAnswer(question({ type: 'information', editable: false, shape: 'number', field: 'count', min: 0, max: 2, targets: [1], value }));
    expect(result).toEqual({ answer: value });
    expect(result?.answer).not.toBe(value);
    (result?.answer as typeof value).metadata.seats.push(3);
    expect(value.metadata.seats).toEqual([1, 2]);
  });

  it('resolves shape none even if marked editable', () => {
    expect(resolveFixedStorytellerAnswer(question({ type: 'information', editable: true, shape: 'none', targets: [1], value: { type: 'fixed', yes: false } }))).toEqual({ answer: { type: 'fixed', yes: false } });
  });

  it('leaves editable information to the model even when only one numeric value is allowed', () => {
    expect(resolveFixedStorytellerAnswer(question({ type: 'information', editable: true, shape: 'number', field: 'count', min: 1, max: 1, targets: [1], value: { type: 'count', count: 1 } }))).toBeUndefined();
  });

  it('leaves grimoire edits, pair information and bluffs to the model', () => {
    for (const form of [
      { type: 'grimoire', editable: true, players: [], roles: [], perceivedRoles: [] },
      { type: 'pairInformation', pairs: [{ first: 1, second: 2, roles: ['washerwoman'] }], allowNone: false },
      { type: 'bluffs', roles: [], count: 3 },
    ] satisfies QuestionForm[]) expect(resolveFixedStorytellerAnswer(question(form))).toBeUndefined();
  });

  it('never infers answers from prompts, absent forms or non-freeform candidates', () => {
    expect(resolveFixedStorytellerAnswer(question())).toBeUndefined();
    expect(resolveFixedStorytellerAnswer({ type: 'choosePlayer', prompt: 'confirm true', candidates: [{ seat: 1, alive: true }], count: { min: 0, max: 1 } })).toBeUndefined();
    expect(resolveFixedStorytellerAnswer({ type: 'registerPlayer', prompt: 'confirmation', player: { seat: 1, alive: true }, allowed: [{ team: 'minion' }] })).toBeUndefined();
    expect(resolveFixedStorytellerAnswer(question({ type: 'future' } as unknown as QuestionForm))).toBeUndefined();
  });
  it('resolves only a unique information plan with a unique registration basis', () => {
    const plan = { id: 'p', revision: 1, actionId: 'a', options: [{ id: 'o', message: { type: 'evilNeighborCount' as const, count: 0 }, registrationVariantIds: [] }], defaultVariantByOption: {} };
    expect(resolveFixedStorytellerAnswer(question({ type: 'informationPlan', plan, registrationVariants: [] }))).toEqual({ answer: { planId: 'p', revision: 1, optionId: 'o' } });
    expect(resolveFixedStorytellerAnswer(question({ type: 'informationPlan', plan: { ...plan, options: [...plan.options, { ...plan.options[0]!, id: 'other' }] }, registrationVariants: [] }))).toBeUndefined();
  });
});
