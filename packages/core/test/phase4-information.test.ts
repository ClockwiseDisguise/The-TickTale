import {expect, it} from 'vitest';
import {gameInformationSchema} from '../src/journal/index.js';
it('accepts a private alignment roster without classifying it as Minion or Demon recognition', () => {
  const info = {type: 'alignmentPlayers', alignment: 'good', players: [{seat: 1}, {seat: 3}]};
  expect(gameInformationSchema.safeParse(info).success).toBe(true);
  expect(gameInformationSchema.safeParse({...info, role: 'secret-source'}).success).toBe(false);
});
