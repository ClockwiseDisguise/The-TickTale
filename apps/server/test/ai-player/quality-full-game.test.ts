import { expect, it } from 'vitest';
import * as fullGame from '../support/quality-full-game.js';

it('runs an isolated eight-AI room with the normal automated storyteller to a verdict using only offline transport', async () => {
  const report = await fullGame.runQualityGame();
  expect(report.mode).toBe('dry-run');
  expect(report.reason).toBe('outcome');
  expect(report.verdict?.winner).toMatch(/good|evil/);
  expect(report.seats).toHaveLength(8);
  expect(report.attempts.map(row => row.actorKind)).toEqual(expect.arrayContaining(['player', 'storyteller']));
  expect(report.attempts).toContainEqual(expect.objectContaining({ thinking: 'enabled', effort: 'low' }));
  expect(report.attempts).toContainEqual(expect.objectContaining({ task: 'nomination', thinking: 'disabled' }));
  expect(report.attempts.length).toBe(report.transmissions);
}, 30_000);

it('stops the isolated run at the first authentication rejection and preserves the failure receipt', async () => {
  let issued = 0;
  const report = await fullGame.runQualityGame({ live: {
    model: 'test', baseUrl: 'https://scripted.invalid/v1/chat/completions', apiKey: 'synthetic',
    fetch: async () => { issued++; return new Response('{}', { status: 401 }); },
  } });
  expect(report.reason).toBe('provider-http-401');
  expect(report.verdict).toBeNull();
  expect(issued).toBe(1);
  expect(report.statuses).toEqual([401]);
}, 30_000);
