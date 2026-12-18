import {
  createInMemoryAccountRepository, createInMemoryAdmissionPluginStateRepository,
  createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository, createInMemoryFriendRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import {
  PROTOCOL_VERSION, clientRequestSchema, createCustomScriptRequestSchema, simulationResponseSchema,
  type AccountProfileDto, type ClientRequest, type SimulationOperation, type SimulationState,
} from '@ticktale/protocol';
import { createAccountServices } from '../src/application/accounts/services.js';
import { createApplication } from '../src/application/create-application.js';
import { createSinglePlayerService } from '../src/application/simulator/single-player.js';
import { createMemoryRecordRepositories } from '../src/infrastructure/record-repositories.js';
import { rehearsals, scriptOf, type Start } from '../../web/preview/storyteller/scripts.js';

// 仅供本地预览。每次进入都用独立的内存服务，不读写开发账号、当前对局或战绩。
export async function openRehearsal(start: Start) {
  const match = rehearsals.find(row => row.starts.some(([key]) => key === start));
  if (!match) throw new Error('未知的演练起点');
  const item = match;
  const owner: AccountProfileDto = {
    id: crypto.randomUUID(), username: 'rehearsal', displayName: '说书人', email: 'practice@example.invalid',
    avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: Date.now(),
    recordsVisibility: 'private', tutorialSeen: true, role: 'user',
  };
  const services = createAccountServices(
    createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
      sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
      aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(),
      cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository(),
    },
  );
  const service = createSinglePlayerService({
    now: Date.now,
    createRuntime: (now, options) => createApplication(services, 'preview', { ...options, now, recordGame: false }),
  });
  try {
    let state = (await service.create(owner, { mode: 'live-storytelling' })).state!;
    const roomId = state.snapshot.room.id;
    const operate = (op: SimulationOperation) => service.operate(owner, state.id, op);
    async function send(type: ClientRequest['type'], fields: object, seat?: number, expectedCursor?: number) {
      const request = clientRequestSchema.parse({
        version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload: { roomId, ...fields },
      });
      state = (await operate(seat ? { type: 'act', seat, request }
        : { type: 'request', actorId: owner.id, request, expectedCursor })).state!;
    }
    const host = (type: string) => send('game.command', { command: { type } });
    const game = () => state.snapshot.game!;
    const answer = async (role: string, value: unknown) => {
      const decision = game().decisions[0];
      if (!decision || decision.roleId !== role) throw new Error('预期 ' + role + '，当前为 ' + decision?.prompt);
      await send('decision.answer', { decisionId: decision.id, answer: value });
    };
    const inform = (role: string) => {
      const plan = game().decisions[0]?.informationPlan?.plan;
      if (!plan || plan.options.length !== 1) throw new Error('未找到唯一的告知内容');
      const option = plan.options[0]!;
      const variant = option.registrationVariantIds[0];
      return answer(role, { planId: plan.id, revision: plan.revision, optionId: option.id,
        ...(variant ? { registrationVariantId: variant } : {}) });
    };
    async function prepare() {
      await send('game.start', { configuration: {
        seatCount: item.seats.length,
        script: { id: item.id, ...createCustomScriptRequestSchema.parse(scriptOf(item)) },
        times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
        rolePresets: item.seats.map((role, index) => ({ seat: index + 1, role })),
      } });
      if (start === 'deal') return;
      await host('enterNight');
      if (item.id === 'oracle') {
        if (start === 'poison') return;
        await answer('poisoner', [3]);
        if (start === 'empath') return;
        await inform('empath');
        if (start === 'mark') return;
        await answer('fortuneteller', [3]);
        if (start === 'divine') return;
        await answer('fortuneteller', [2, 3]);
        await inform('fortuneteller');
        return;
      }
      if (start === 'courtier') await answer('philosopher', 'empath');
      if (item.id === 'borrow' || start === 'spy') return;
      await host('enterDay');
      if (start === 'visit') return;
      await host('nominations');
      if (item.id === 'square') {
        await send('game.command', { command: { type: 'nominate', nominee: 4 } }, 1);
        await host('startVote');
        if (start === 'vote') return;
        const { id: voteId, order } = game().voting!;
        for (const seat of [1, 2, 3]) await send('vote.set', { voteId, votes: 1 }, seat);
        for (let i = 0; i < order.length; i++) await send('vote.advance', { voteId }, undefined, i);
        await host('endNominations');
        await host('execute');
        await answer('boomdandy', [1, 2]);
        return;
      }
      await host('endNominations');
      if (game().dayStage === 'execution') await host('execute');
      await host('enterNight');
      if (start === 'raven') await answer('imp', [1]);
      if (start === 'fate') await answer('alhadikhia', [1, 2, 3]);
    }
    await prepare();
    const initial: SimulationState = simulationResponseSchema.parse({ state }).state!;
    return { initial, operate, dispose: () => service.dispose() };
  } catch (error) {
    await service.dispose();
    throw error;
  }
}
