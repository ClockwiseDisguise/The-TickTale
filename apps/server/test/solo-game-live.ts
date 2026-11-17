import { writeFileSync } from 'node:fs';
import { createCredentialCipher } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { createLlmPlayer } from '@ticktale/llm';
import { createInMemoryAccountRepository, createInMemoryFriendRepository, createInMemoryGameStatsRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore, createInMemoryAiSettingsRepository,
  createInMemoryAiPresetRepository } from '@ticktale/persistence';
import { clientRequestSchema, PROTOCOL_VERSION, type ClientRequest, type SoloGameState } from '@ticktale/protocol';
import { createAccountServices } from '../src/composition/services.js';
import { createApplication } from '../src/application/create-application.js';
import { createSoloGameService } from '../src/application/services/solo-game.js';
import type { SoloGameUsageSummary } from '../src/application/services/solo-game-usage.js';

/** Explicit CLI for a local, synthetic, real-clock first-day smoke test. */
async function main() {
  if (process.argv[2] !== '--live' || !process.argv[3]) throw new Error('Use --live OUTPUT.json');
  const endpoint = process.env.TICKTALE_QUALITY_BASE_URL;
  const model = process.env.TICKTALE_QUALITY_MODEL;
  const apiKey = process.env.TICKTALE_QUALITY_API_KEY;
  if (!endpoint || !model || !apiKey) throw new Error('Quality configuration missing');
  const out = process.argv[3];
  // Reserve the output before starting paid requests.
  writeFileSync(out, '', { flag: 'wx' });
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(), createInMemoryGameStatsRepository(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 60_000,
      aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(),
      aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 11)) });
  const owner = { id: 'synthetic-human', username: 'synthetic', displayName: '测试玩家', email: 'synthetic@example.invalid',
    avatar: null, createdAt: Date.now(), recordsVisibility: 'private' as const, role: 'user' as const };
  const preset = await services.aiPresets.create({ name: 'Synthetic live', baseUrl: endpoint });
  await services.aiSettings.update(owner.id as AccountId, [{ id: 'quality', presetId: preset.id, model, apiKey }]);
  let summary: SoloGameUsageSummary | undefined;
  const warnings: string[] = [];
  const now = Date.now;
  const started = now();
  const service = createSoloGameService({ now, manualClock: true,
    createRuntime: (clock, usage) => createApplication(services, 'synthetic-session', { now: clock, manualClock: true, recordGame: false,
      onModelRequest: usage?.onRequest, storytellerSignal: usage?.signal }),
    createPlayer: (_account, clock, usage) => createLlmPlayer({ loadCredentials: () => services.aiSettings.credentials(owner.id as AccountId), now: clock, onRequest: usage?.onRequest }),
    onUsage: value => { summary = value; }, onFailure: message => warnings.push(message),
  });
  const events: { elapsedMs: number; phase: string }[] = [];
  const messages = new Map<string, { elapsedMs: number; sender: string; body: string }>();
  let state: SoloGameState | undefined;
  async function send(type: ClientRequest['type'], payload: Record<string, unknown> = {}) {
    return service.operate(owner, state!.id, { type: 'request', request: clientRequestSchema.parse({
      version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type,
      payload: { roomId: state!.snapshot.room.id, ...payload },
    }) });
  }
  let spoke = false;
  try {
    state = (await service.create(owner)).state!;
    for (const [key, value] of [['night', 15], ['chat', 60], ['nomination', 10], ['debate', 15], ['vote', 5]] as const) await send('room.setTime', { key, value });
    await send('game.start');
    while (now() - started < 105_000) {
      await service.tick();
      state = (await service.mine(owner)).state!;
      const game = state.snapshot.game;
      if (game) {
        const phase = `${game.dayNumber}/${game.phase}/${game.dayStage ?? ''}/${game.lifecycle}`;
        if (events.at(-1)?.phase !== phase) events.push({ elapsedMs: now() - started, phase });
        for (const event of state.chatEvents) messages.set(`${event.channel}:${event.entry.seq}`, {
          elapsedMs: event.entry.at - started, sender: event.entry.sender.displayName, body: event.entry.body });
        for (const decision of game.decisions.filter(row => row.canAnswer)) {
          if (decision.type === 'choosePlayer') await send('decision.answer', { decisionId: decision.id, answer: decision.candidates.slice(0, decision.min) });
          else if (decision.type === 'chooseRole') await send('decision.answer', { decisionId: decision.id, answer: decision.roles[0] });
          else if (decision.type === 'chooseAlignment') await send('decision.answer', { decisionId: decision.id, answer: 'good' });
        }
        if (game.phase === 'day' && !spoke) {
          await send('chat.send', { channel: 'public', body: '2号，你有什么线索？我先听大家核对信息。' });
          spoke = true;
        }
        if (game.lifecycle === 'ended') break;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  } finally {
    service.dispose();
    await new Promise(resolve => setTimeout(resolve, 1100));
    writeFileSync(out, JSON.stringify({ model, realClock: true, elapsedMs: now() - started, events, messages: [...messages.values()], warnings,
      finalLifecycle: state?.snapshot.game?.lifecycle, usage: summary }, null, 2) + '\n');
  }
  const aiMessages = [...messages.values()].filter(message => message.sender !== owner.displayName).length;
  if (!spoke || !summary || summary.requests === 0 || aiMessages === 0) throw new Error('Smoke test did not reach a model-driven day or AI reply');
  console.log('Real-clock smoke report saved');
}
main().catch(() => { console.error('Synthetic live smoke failed; inspect its local report.'); process.exitCode = 1; });
