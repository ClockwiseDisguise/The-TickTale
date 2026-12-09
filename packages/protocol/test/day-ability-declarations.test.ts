import { expect, it } from 'vitest';
import { dayAbilitySchema, gameActionSchema, gameSchema } from '../src/dto/game.js';

it('accepts a madness judgment without a written reason', () => {
  expect(gameActionSchema.safeParse({ type: 'judgeMadness', target: 2, evidence: '', intentId: 'madness-no-reason' }).success).toBe(true);
  expect(gameActionSchema.safeParse({ type: 'judgeMadness', target: 2, evidence: '\u0000', intentId: 'madness-invalid' }).success).toBe(false);
});

it('transports an arbitrary plugin action and remaining count without a role catalogue', () => {
  expect(dayAbilitySchema.parse({role: 'unlisted-researcher', epoch: 'new-instance', remaining: 9}))
    .toEqual({role: 'unlisted-researcher', epoch: 'new-instance', remaining: 9});
});

it('transports declared vote constraints for an uncatalogued role', () => {
  const role = 'unlisted-researcher';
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

it('carries server-scoped declaration registration choices only on approval', () => {
  const approval = {type:'reviewDeclaration',id:'review',actor:1,day:1,allow:true,
    registration:{planId:'plan',revision:1,authorityRevision:'authority',choices:[{queryId:'query',
      identity:{seat:2,role:'imp',team:'demon',alignment:'good'}}]}};
  expect(gameActionSchema.safeParse(approval).success).toBe(true);
  expect(gameActionSchema.safeParse({...approval,allow:false}).success).toBe(false);
  expect(gameActionSchema.safeParse({...approval,registration:{...approval.registration,choices:[{
    ...approval.registration.choices[0],scope:{actionId:'forged-action'}},
  ]}}).success).toBe(false);
});
