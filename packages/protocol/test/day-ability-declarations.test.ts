import { expect, it } from 'vitest';
import { dayAbilitySchema, gameActionSchema, gameSchema } from '../src/dto/game.js';

it('transports an arbitrary plugin action and remaining count without a role catalogue', () => {
  expect(dayAbilitySchema.parse({role: 'unlisted-researcher', epoch: 'new-instance', remaining: 9}))
    .toEqual({role: 'unlisted-researcher', epoch: 'new-instance', remaining: 9});
});

it.each(['philosopher', 'unlisted-researcher'])('transports a declared known vote constraint for %s', role => {
  const game = {id: 'game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1,
    players: [{seat: 1, alive: true}, {seat: 2, alive: true}], self: {seat: 1, role, alignment: 'good'},
    journalHead: 0, journalEpoch: 'game:seat1', decisions: [],
    voting: {id: 'vote', nominator: 1, nominee: 2, order: [1, 2], cursor: 0, deadline: 1000, ballots: []},
    nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
    butlerVote: {master: 2, unlocked: false}};
  expect(gameSchema.parse(game).butlerVote).toEqual({master: 2, unlocked: false});
});

it('accepts private visit route data while leaving role-specific validation to the plugin', () => {
  expect(gameActionSchema.parse({type: 'privateVisit', intentId: 'private', request: {type: 'unlisted-visit'}}))
    .toEqual({type: 'privateVisit', intentId: 'private', request: {type: 'unlisted-visit'}});
  expect(gameActionSchema.safeParse({type: 'privateVisit', intentId: 'private', request: {type: ''}}).success).toBe(false);
});
