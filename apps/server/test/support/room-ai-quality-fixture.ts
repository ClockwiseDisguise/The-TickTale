import { vi } from 'vitest';
import type { AccountId, RandomSource } from '@ticktale/core';
import type { ChatFetch } from '@ticktale/llm';
import { createApplication, type ApplicationOptions } from '../../src/application/create-application.js';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createServer } from '../../src/server.js';

const logger = { info() {}, warn() {}, error() {} };
const config = readServerConfig({ TICKTALE_STORAGE: 'memory', TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64') });
const random: RandomSource = { next: () => 0, int: min => min, pick: rows => rows[0]!, shuffle: rows => [...rows] };
export const owner = { id: 'fixture-host', displayName: '主持' };

export async function qualityServer(fake: ChatFetch, now: () => number, fallback = false, onRoomUsage?: ApplicationOptions['onRoomUsage']) {
  const container = await createAccountContainer(config, logger, { now });
  const preset = await container.aiPresets.create({ name: 'fixture', baseUrl: 'https://offline.invalid' });
  await container.aiSettings.update(owner.id as AccountId, [{ id: 'primary', presetId: preset.id, model: 'script', apiKey: 'synthetic' },
    ...(fallback ? [{ id: 'secondary', presetId: preset.id, model: 'script-fallback', apiKey: 'synthetic-fallback' }] : [])]);
  const server = await createServer({ config, container, logger, now, random, playerRandom: () => 0, playerFetch: fake,
    manualClock: true, onRoomUsage, playerTiming: { humanPauseMs: 0, publicGapMs: [0, 0], publicCooldownMs: [0, 0],
      directCooldownMs: [0, 0], delaysMs: { opening: [0, 0], proactive: [0, 0], mentioned: [0, 0], reply: [0, 0], defense: [0, 0] } } });
  const runtime = vi.mocked(createApplication).mock.results.at(-1)!.value as ReturnType<typeof createApplication>;
  const createPlayer = vi.mocked(createApplication).mock.calls.at(-1)![2]!.createRoomPlayer!;
  return { server, runtime, createPlayer };
}
