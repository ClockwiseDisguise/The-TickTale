import { expect, it } from 'vitest';
import { aiPresetSchema, createAiPresetRequestSchema, updateAiPresetRequestSchema } from '../src/index.js';

const capabilities = { thinking: true, reasoningEfforts: ['low', 'high'], maxOutputTokens: 8192 };
it('accepts administrator capabilities on preset creation, capability-only updates, and public preset reads', () => {
  expect(createAiPresetRequestSchema.parse({ name: 'Proxy', baseUrl: 'https://proxy.example/chat/completions', capabilities }))
    .toHaveProperty('capabilities', capabilities);
  expect(updateAiPresetRequestSchema.parse({ capabilities })).toEqual({ capabilities });
  expect(aiPresetSchema.parse({ id: 'proxy', name: 'Proxy', baseUrl: 'https://proxy.example/chat/completions', capabilities }))
    .toHaveProperty('capabilities', capabilities);
});
it.each([
  { thinking: true, reasoningEfforts: ['medium'] }, { thinking: 'true', reasoningEfforts: [] },
  { thinking: false, reasoningEfforts: ['low', 'low'] }, { thinking: false, reasoningEfforts: [], maxOutputTokens: 0 },
])('rejects invalid preset capabilities %j', capabilities => {
  expect(updateAiPresetRequestSchema.safeParse({ capabilities }).success).toBe(false);
});
