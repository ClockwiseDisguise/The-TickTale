import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { journalEntrySchema, type StorytellerContextSnapshot, type StorytellerQuestion } from '@ticktale/core';
import { buildStorytellerContext } from '../src/storyteller/prompts/context.js';
import { buildStorytellerPrompt } from '../src/storyteller/prompts/prompt.js';

const corpus = JSON.parse(readFileSync(new URL('./quality/cases.json', import.meta.url), 'utf8')) as {
  cases: {id: string; context: StorytellerContextSnapshot; question: StorytellerQuestion}[]};

it.each(corpus.cases)('uses a complete consistent board and executable historical sources for $id', item => {
  expect(item.context.players).toHaveLength(8);
  const seats = new Set(item.context.players.map(player => player.seat));
  expect(seats.size).toBe(8);
  for (const entry of item.context.journal) expect(journalEntrySchema.parse(entry)).toEqual(entry);
  const question = {...item.question, schema: {parse: (value: unknown) => value}} as StorytellerQuestion;
  if (question.type === 'freeform' && question.form?.type === 'information') {
    expect(question.form.targets.every(seat => seats.has(seat))).toBe(true);
    const redHerring = item.context.journal.find(entry => entry.event.type === 'setup.applied'
      && entry.event.rule === 'redHerring')!;
    const herringSeat = redHerring.event.type === 'setup.applied' ? redHerring.event.targetSeat : undefined;
    const truth = question.form.targets.some(seat => seat === herringSeat
      || item.context.players.find(player => player.seat === seat)?.role === 'imp');
    expect((question.reference as {yes: boolean}).yes).toBe(truth);
    if (!question.form.editable) expect(question.form.value.yes).toBe(truth);
  }
  if (question.registrationQuery?.purpose === 'slayerShot') expect(item.context.phase).toBe('day');
  const context = buildStorytellerContext(item.context, question);
  expect(() => buildStorytellerPrompt(question, context)).not.toThrow();
  expect(context.ongoingChoices).toMatchObject([{actorSeat: 1, event: {rule: 'redHerring', targetSeat: 5}}]);
});
