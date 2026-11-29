import { describe, expect, it } from 'vitest';
import { aiSettingsResponseSchema, testAiSettingsRequestSchema, updateAiSettingsRequestSchema } from '../src/index.js';

const entry = { presetId: 'primary', model: 'deepseek-flash' };
describe('AI generation settings wire contract', () => {
  it('accepts explicit generation controls and explicit restoration of defaults for save and test', () => {
    for (const controls of [{ reasoningEffort: 'low', maxTokens: 2048 }, { reasoningEffort: 'auto', maxTokens: null }]) {
      expect(updateAiSettingsRequestSchema.parse({ entries: [{ ...entry, ...controls }] }).entries[0]).toMatchObject(controls);
      expect(testAiSettingsRequestSchema.parse({ ...entry, ...controls })).toMatchObject(controls);
    }
  });
  it.each([{ maxTokens: 0 }, { maxTokens: 1.5 }, { maxTokens: 393217 }, { reasoningEffort: 'medium' }])('rejects invalid controls %j', controls => {
    expect(updateAiSettingsRequestSchema.safeParse({ entries: [{ ...entry, ...controls }] }).success).toBe(false);
    expect(testAiSettingsRequestSchema.safeParse({ ...entry, ...controls }).success).toBe(false);
  });
  it('reads both old responses and configured controls without exposing credentials', () => {
    const summary = { ...entry, id: 'entry-1', baseUrl: 'https://api.deepseek.com/chat/completions',
      hasKey: true, available: true, thinking: 'enabled' };
    expect(aiSettingsResponseSchema.parse({ entries: [summary], updatedAt: 1 }).entries[0]).toEqual(summary);
    expect(aiSettingsResponseSchema.parse({ entries: [{ ...summary, reasoningEffort: 'low', maxTokens: 2048 }], updatedAt: 1 })
      .entries[0]).toMatchObject({ reasoningEffort: 'low', maxTokens: 2048 });
  });
});
