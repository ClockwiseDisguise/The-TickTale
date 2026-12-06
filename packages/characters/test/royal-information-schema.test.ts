import { expect, it } from 'vitest';
import { gameInformationSchema } from '@ticktale/core';
import { renderInformation } from '../src/reference.js';

it.each([
  {type:'kingRole',role:'chef'},
  {type:'kingKnown',player:{seat:2}},
  {type:'choirboyDemon',player:{seat:3}},
])('validates and renders $type through the shared backend information path', message => {
  expect(renderInformation(gameInformationSchema.parse(message))).toBeTruthy();
});

it('does not let King role information carry a hidden player seat', () => {
  expect(gameInformationSchema.safeParse({type:'kingRole',role:'chef',player:{seat:2}}).success).toBe(false);
});
