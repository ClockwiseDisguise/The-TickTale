import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { lookup } from 'node:dns/promises';
import { Agent, request as secureRequest } from 'node:https';
import { createOfficialRegistry } from '../../../../packages/characters/src/index.js';
import { renderJournalEntry } from '../../../../packages/characters/src/journal-text.js';
import { builtInScripts } from '../../../../packages/content/src/role-catalogue.js';
import type { ApplicationActor, ChatEvent } from '../../../../packages/communication/src/index.js';
import type { AccountId } from '../../../../packages/core/src/index.js';
import type { ChatFetch, PlayerCallOptions, PromptMessage } from '../../../../packages/llm/src/index.js';
import { clientRequestSchema, PROTOCOL_VERSION, type ClientRequest, type DecisionDto, type GameDto, type JournalPageDto, type RoomViewDto } from '../../../../packages/protocol/src/index.js';
import { loadRoomPlayerContent } from '../../../../apps/server/src/application/ai-player/runtime/player-content.js';
import { createRoomPlayerModel } from '../../../../apps/server/src/application/ai-player/runtime/room-player-model.js';
import { createApplication } from '../../../../apps/server/src/application/create-application.js';
import { createAccountContainer } from '../../../../apps/server/src/infrastructure/account-container.js';
import { readServerConfig } from '../../../../apps/server/src/infrastructure/env.js';
import { createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { createProviders } from '../../../../speech-lab/providers.mjs';
import { createApiLookup } from './diagnostic-dns.js';
import { canOpenHumanChat, createCollector, mentionsSeat, usageOf, type HumanVote } from './diag-collector.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const MODEL = 'gpt-6-luna';
const STORE_DIR = path.join(REPO_ROOT, '.data/speech-lab');
const OLD_RAW = path.resolve(import.meta.dirname, '../raw');

interface HumanSpec {
  seat: number;
  label: string;
  persona: string;
  talkativeness: 'high' | 'medium' | 'low';
  willingToNominate: boolean;
}

interface GamePlan {
  id: string;
  scriptId: 'tb' | 'bmr' | 'snv';
  scriptFullId: string;
  scriptName: string;
  seatCount: 5 | 8 | 12;
  seed: number;
  human?: HumanSpec;
  times: { night: number; chat: number; nomination: number; debate: number; vote: number };
  maxDay: number;
  maxTransmissions: number;
  maxWallMs: number;
}

export const PLANS: GamePlan[] = [
  {
    id: '01-tb-5p-human-casual',
    scriptId: 'tb', scriptFullId: 'trouble-brewing', scriptName: '暗流涌动',
    seatCount: 5, seed: 25011,
    human: {
      seat: 3, label: '轻松话唠型真人',
      persona: '你是普通微信群友来玩血染钟楼，说话很随性自然、口语化、偶尔开个小玩笑或吐槽节奏太像开会；首轮不急着把底牌全倒出来，喜欢先聊聊气氛；被追问时会用普通人的语气反问或解释，不用“对账/排坑/硬逻辑”这类黑话。',
      talkativeness: 'high', willingToNominate: true,
    },
    times: { night: 45, chat: 75, nomination: 18, debate: 18, vote: 5 },
    maxDay: 6, maxTransmissions: 260, maxWallMs: 14 * 60_000,
  },
  {
    id: '02-tb-8p-all-ai',
    scriptId: 'tb', scriptFullId: 'trouble-brewing', scriptName: '暗流涌动',
    seatCount: 8, seed: 25022,
    times: { night: 55, chat: 100, nomination: 18, debate: 20, vote: 5 },
    maxDay: 7, maxTransmissions: 450, maxWallMs: 32 * 60_000,
  },
  {
    id: '03-tb-12p-human-quiet',
    scriptId: 'tb', scriptFullId: 'trouble-brewing', scriptName: '暗流涌动',
    seatCount: 12, seed: 25033,
    human: {
      seat: 5, label: '偏沉默观望型真人',
      persona: '你是比较谨慎慢热的真人玩家，平时话少（10-25字），开局不想太早报身份，想先听别人聊；如果一群人连番点名催你或乱扣帽子，你会明显有点烦，直接说“别老盯着我逼问，先看别人吧”或简短反驳。',
      talkativeness: 'low', willingToNominate: false,
    },
    times: { night: 75, chat: 125, nomination: 20, debate: 22, vote: 5 },
    maxDay: 9, maxTransmissions: 950, maxWallMs: 55 * 60_000,
  },
  {
    id: '04-bmr-5p-human-newbie',
    scriptId: 'bmr', scriptFullId: 'bad-moon-rising', scriptName: '黯月初升',
    seatCount: 5, seed: 25044,
    human: {
      seat: 2, label: '半新手真人',
      persona: '你是刚接触黯月初升不久的真人玩家，打字随性简短，遇到平安夜或多死会好奇发问“昨晚怎么没死人啊”“这局怎么一下死俩”，有时拿不准要不要跳牌，需要大家好好解释而不是审讯你。',
      talkativeness: 'medium', willingToNominate: false,
    },
    times: { night: 50, chat: 80, nomination: 18, debate: 18, vote: 5 },
    maxDay: 7, maxTransmissions: 300, maxWallMs: 22 * 60_000,
  },
  {
    id: '05-bmr-8p-human-active',
    scriptId: 'bmr', scriptFullId: 'bad-moon-rising', scriptName: '黯月初升',
    seatCount: 8, seed: 25055,
    human: {
      seat: 4, label: '主动带节奏真人',
      persona: '你是有一定经验但说话很接地气的真人玩家，喜欢主动聊死因、点名问具体人的想法、觉得某个话题聊太久会说“这事别车轱辘了换个方向吧”，必要时会果断发起提名。',
      talkativeness: 'high', willingToNominate: true,
    },
    times: { night: 60, chat: 100, nomination: 18, debate: 20, vote: 5 },
    maxDay: 8, maxTransmissions: 520, maxWallMs: 35 * 60_000,
  },
  {
    id: '06-bmr-12p-all-ai',
    scriptId: 'bmr', scriptFullId: 'bad-moon-rising', scriptName: '黯月初升',
    seatCount: 12, seed: 25066,
    times: { night: 75, chat: 125, nomination: 20, debate: 22, vote: 5 },
    maxDay: 10, maxTransmissions: 950, maxWallMs: 55 * 60_000,
  },
  {
    id: '07-snv-5p-all-ai',
    scriptId: 'snv', scriptFullId: 'sects-and-violets', scriptName: '梦陨春宵',
    seatCount: 5, seed: 25077,
    times: { night: 50, chat: 80, nomination: 18, debate: 18, vote: 5 },
    maxDay: 7, maxTransmissions: 300, maxWallMs: 22 * 60_000,
  },
  {
    id: '08-snv-8p-human-snarky',
    scriptId: 'snv', scriptFullId: 'sects-and-violets', scriptName: '梦陨春宵',
    seatCount: 8, seed: 25088,
    human: {
      seat: 6, label: '爱吐槽反问型真人',
      persona: '你是机灵爱吐槽的真人玩家，最受不了满屏复读和盘逻辑像做PPT；如果大家一直追问你或者抓着一句小话不放，你会直接吐槽“你们怎么跟复读机似的”“我就随口一说至于全扑上来吗”，说话简短带点活人脾气。',
      talkativeness: 'high', willingToNominate: true,
    },
    times: { night: 60, chat: 100, nomination: 18, debate: 20, vote: 5 },
    maxDay: 8, maxTransmissions: 520, maxWallMs: 35 * 60_000,
  },
  {
    id: '09-snv-12p-human-tough',
    scriptId: 'snv', scriptFullId: 'sects-and-violets', scriptName: '梦陨春宵',
    seatCount: 12, seed: 25099,
    human: {
      seat: 1, label: '强硬抗压型真人',
      persona: '你是脾气直、抗压强的老玩家，说话干脆利落不废话；遇到有人记错事实或无脑跟风踩你，你会当场戳穿并要求对方拿真东西说话，但平时也不会无故瞎逼逼。',
      talkativeness: 'medium', willingToNominate: true,
    },
    times: { night: 75, chat: 125, nomination: 20, debate: 22, vote: 5 },
    maxDay: 10, maxTransmissions: 950, maxWallMs: 55 * 60_000,
  },
];

function resolveScriptRoles(scriptId: 'tb' | 'bmr' | 'snv'): string[] {
  const reg = createOfficialRegistry();
  const byNorm = new Map(reg.all().map(r => [r.id.replaceAll('-', '').toLowerCase(), r.id]));
  const script = builtInScripts.find(s => s.id === scriptId);
  if (!script) throw Error('Missing script ' + scriptId);
  return script.roles.map(r => {
    const found = byNorm.get(r.replaceAll('-', '').toLowerCase());
    if (!found) throw Error(`Unregistered role ${r} in ${scriptId}`);
    return found;
  });
}

function answerFallbackDecision(decision: DecisionDto): unknown {
  switch (decision.type) {
    case 'chooseOption': return decision.options?.[0]?.id;
    case 'choosePlayer': {
      const required = decision.requiredSeats ?? [];
      const seats = [...required, ...decision.candidates.filter(seat => !required.includes(seat))].slice(0, decision.min);
      return decision.kind === 'storyteller' ? seats.map(seat => ({ seat })) : seats;
    }
    case 'chooseRole': return decision.roles[0];
    case 'chooseAlignment': return 'good';
    case 'pairInformation': {
      const pair = decision.pairs[0];
      return pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] } : { type: decision.noneType };
    }
    case 'recognition': return true;
    case 'information': return decision.information!.value;
    case 'informationPlan': {
      const { plan } = decision.informationPlan!;
      return { planId: plan.id, revision: plan.revision, optionId: plan.defaultOptionId ?? plan.options[0]!.id };
    }
    case 'confirmation': return { confirmed: true };
    case 'grimoire': return { confirmed: true, ...(decision.grimoire!.editable ? { players: decision.grimoire!.players } : {}) };
    case 'bluffs': return decision.roles.slice(0, decision.max);
    case 'registerPlayer': return decision.registration!.allowed[0];
    default: throw Error('Unhandled decision ' + decision.type);
  }
}

async function generateHumanReply(
  gw: { model: string; fetch: ChatFetch },
  spec: HumanSpec,
  view: GameDto,
  privateNotes: string[],
  recentChat: { seat?: number; name: string; text: string; channel: string }[],
  situation: string,
  signal: AbortSignal,
): Promise<{ say?: string; nominate?: number | null; vote?: boolean }> {
  const self = view.self;
  if (!self) return {};
  const aliveSeats = view.players.filter(p => p.alive).map(p => p.seat);
  const deadSeats = view.players.filter(p => !p.alive).map(p => p.seat);
  const sys = [
    spec.persona,
    '你正在玩中文《血染钟楼》，不要暴露自己是模型或脚本，像真实人类玩家一样打字。',
    '你看到的“我的私密线索”是你夜间或技能实际收到的真实信息；你可以决定现在藏着、部分说或直接说，但不要编造和自己实际底牌冲突的糊涂话（除非你是邪恶阵营有意伪装）。',
    '发言简短自然（8–45字），带真实情绪与生活化口语，不要机械总结全场，不要每次都说“先听首夜信息”。',
    '只返回合法 JSON：发言任务返回 {"say":"你的话"}（不想说可返回 {"say":""}）；投票任务返回 {"vote":true或false}；提名任务返回 {"nominate":目标座号或null}。',
  ].join('\n');
  const user = JSON.stringify({
    我的座位: self.seat,
    我的底牌: self.role ?? '未知',
    我的阵营: self.alignment ?? '未知',
    我的私密线索: privateNotes.slice(-10),
    我是否存活: view.players.find(p => p.seat === self.seat)?.alive ?? true,
    天数: view.dayNumber,
    阶段: view.dayStage ?? view.phase,
    存活座位: aliveSeats,
    已死座位: deadSeats,
    当前提名: view.pendingNomination ?? (view.voting ? { nominator: view.voting.nominator, nominee: view.voting.nominee } : null),
    最近聊天: recentChat.slice(-14),
    此刻场景: situation,
  });
  try {
    const res = await gw.fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: gw.model,
        messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
        max_completion_tokens: 256,
        reasoning_effort: 'none',
        response_format: { type: 'json_object' },
      }),
      signal,
    });
    if (!res.ok) return {};
    const data = await res.json() as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content ?? '{}';
    const answer = JSON.parse(text);
    return {
      say: typeof answer?.say === 'string' ? answer.say : undefined,
      nominate: Number.isSafeInteger(answer?.nominate) ? answer.nominate : undefined,
      vote: typeof answer?.vote === 'boolean' ? answer.vote : undefined,
    };
  } catch {
    return {};
  }
}

function profileFor(providers: ReturnType<typeof createProviders>) {
  return providers.list().find((p: { model: string; hasKey: boolean; inputPrice: number; outputPrice: number; url: string }) =>
    p.model === MODEL && p.hasKey && p.inputPrice && p.outputPrice
    && p.url === 'https://api.openai.com/v1/chat/completions');
}

async function runSingleGame(plan: GamePlan, outPath: string) {
  const startedAt = Date.now();
  console.log(`[START] ${plan.id} (${plan.scriptName} ${plan.seatCount}p${plan.human ? ` +human@${plan.human.seat}` : ' all-AI'})`);

  const controller = new AbortController();
  const wallTimer = setTimeout(() => controller.abort(new Error('wall-limit')), plan.maxWallMs);
  wallTimer.unref();

  // The gateway resolves and verifies the official endpoint and injects credentials internally.
  // Only pool connections within a single game. Keep the original per-room limit.
  // Follow the workstation's configured HTTPS proxy. The gateway still pins the checked
  // address, verifies api.openai.com over TLS and authorizes no other API URL.
  const agent = new Agent({ keepAlive: true, maxSockets: 10, maxFreeSockets: 4, timeout: 45_000, proxyEnv: process.env });
  controller.signal.addEventListener('abort', () => agent.destroy(), { once: true });
  const secureLookup = process.argv.includes('--secure-dns') ? createApiLookup(controller.signal) : undefined;
  const providers = createProviders(STORE_DIR, {
    allowNetwork: true, timeoutMs: 55_000,
    // Keep DNS and socket errors distinct from a rejected model request. Never log
    // a provider response, address, request header, arbitrary message or stack.
    async lookup(host: string) {
      for (let attempt = 0; ; attempt++) {
        try { return secureLookup ? await secureLookup(host) : await lookup(host, { all: true }); }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          const transient = code === 'EAI_AGAIN' || code === 'ENOTFOUND' || code === 'ECONNRESET' || code === 'ETIMEDOUT';
          console.log('  [' + plan.id + '] DNS ' + (transient ? code : 'failed'));
          if (!transient || attempt >= 2 || controller.signal.aborted) throw error;
          await delay(300 * (attempt + 1), undefined, { signal: controller.signal });
        }
      }
    },
    request(options: any, reply: any) {
      const req = secureRequest({ ...options, agent }, reply);
      req.on('error', (error: NodeJS.ErrnoException) => {
        const code = error.code ?? '';
        if (!controller.signal.aborted && code !== 'ABORT_ERR') {
          console.log('  [' + plan.id + '] socket ' + (/^E[A-Z_]{2,40}$/.test(code) ? code : 'failed'));
        }
      });
      return req;
    },
  });
  const profile = profileFor(providers);
  if (!profile) throw Error('unavailable');

  let totalInput = 0, totalOutput = 0, totalCached = 0, totalCalls = 0, failedCalls = 0;
  const ledger = { reserve() { return () => {}; } };
  const gateway = providers.gateway(profile.id, ledger);

  let transmissions = 0;
  let stopReason = '';
  let consecutiveFailures = 0;

  const startWall = Date.now();
  const startPerf = performance.now();
  const now = () => startWall + Math.floor(performance.now() - startPerf);
  const collector = createCollector(now, startWall);
  const bindingContext = new AsyncLocalStorage<{ call: PlayerCallOptions }>();
  type Origin = 'player' | 'storyteller' | 'human';
  const requests: {
    atMs: number; durationMs: number; origin: Origin; requestId?: string; httpStatus: number | null;
    usage: ReturnType<typeof usageOf>; error?: string;
  }[] = [];

  const trackedFetch = (origin: Origin): ChatFetch => async (url, init) => {
    controller.signal.throwIfAborted();
    if (origin !== 'human' && transmissions >= plan.maxTransmissions) stopReason ||= 'request-limit';
    if (stopReason) throw Error(stopReason);
    if (origin !== 'human') transmissions++;
    totalCalls++;
    const signal = AbortSignal.any([init.signal as AbortSignal, controller.signal]);
    const record: typeof requests[number] = {
      origin, atMs: now() - startWall, durationMs: 0, usage: null, httpStatus: null,
      requestId: bindingContext.getStore()?.call.requestId,
    };
    requests.push(record);
    try {
      // Leave retries to the actual room provider: one physical request per measurement.
      const res = await gateway.fetch(url, { ...init, signal });
      record.httpStatus = res.status;
      if (res.ok) {
        consecutiveFailures = 0;
        const json = await res.clone().json() as { usage?: Parameters<typeof usageOf>[0] };
        record.usage = usageOf(json.usage);
        totalInput += record.usage?.inputTokens ?? 0;
        totalOutput += record.usage?.outputTokens ?? 0;
        totalCached += record.usage?.cachedInputTokens ?? 0;
      } else {
        failedCalls++;
        consecutiveFailures++;
        console.log('  [' + plan.id + '] HTTP ' + res.status + ' (' + origin + ')');
      }
      return res;
    } catch (err) {
      record.error = signal.aborted ? 'aborted' : 'transport';
      if (!signal.aborted) {
        failedCalls++;
        consecutiveFailures++;
        const note = err instanceof Error ? err.message : '';
        const category = note.startsWith('接口只能连接公网') ? 'dns-validation'
          : note.startsWith('接口配置已更改') || note.startsWith('无法读取本地接口') ? 'configuration'
          : note.startsWith('接口没有返回') ? 'invalid-response'
          : note.startsWith('请求需要有效') ? 'invalid-message' : 'transport';
        console.log('  [' + plan.id + '] ' + category + ' (' + origin + ')');
      }
      throw err;
    } finally {
      if (consecutiveFailures >= 5) stopReason ||= 'provider-repeated-failure';
      record.durationMs = now() - startWall - record.atMs;
    }
  };

  const roles = resolveScriptRoles(plan.scriptId);
  const registry = createOfficialRegistry();
  const content = await loadRoomPlayerContent(registry.all().map(r => r.id));
  const config = readServerConfig({
    TICKTALE_STORAGE: 'memory',
    TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64'),
  });
  const owner = { id: 'diag-host', displayName: '主持' };
  const warnings: string[] = [];
  const failures: string[] = [];
  const logger = {
    info() {},
    // Provider error text and stack traces may contain configuration or headers.
    warn: () => warnings.push('warning'),
    error: () => warnings.push('error'),
  };

  const container = await createAccountContainer(config, { ...logger, warn() {} }, { now });
  const preset = await container.aiPresets.create({
    name: 'diag-luna',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    capabilities: { thinking: true, reasoningEfforts: ['low'] },
  });
  await container.aiSettings.update(owner.id as AccountId, [{
    id: 'only',
    presetId: preset.id,
    model: profile.model,
    apiKey: 'handled-by-gateway',
    thinking: 'enabled',
    reasoningEffort: 'low',
  }]);

  const playerCalls: any[] = [];
  const chatLog: ChatEvent[] = [];
  const playerFetchInner = trackedFetch('player');
  const storytellerFetch = trackedFetch('storyteller');
  const humanGateway = { model: profile.model, fetch: trackedFetch('human') };

  const wrappedPlayerFetch: ChatFetch = async (url, init) => {
    const wire = JSON.parse(init.body) as { messages: PromptMessage[]; model: string; max_completion_tokens?: number; max_tokens?: number; reasoning_effort?: string };
    const binding = bindingContext.getStore()?.call;
    const input = JSON.parse(wire.messages[1]!.content);
    const t0 = performance.now();
    const record: any = {
      atMs: now() - startWall,
      seat: input.self?.seat,
      role: input.self?.role,
      alignment: input.self?.alignment,
      alive: input.self?.alive,
      day: input.day,
      phase: input.phase,
      dayStage: input.dayStage,
      stage: input.dayStage ?? input.phase,
      dayCourt: input.dayCourt,
      task: input.task,
      prefetched: input.task?.prefetched,
      riskAlerts: input.task?.riskAlerts,
      orderIndex: input.dayCourt?.active?.myOrderIndex,
      deadlineMs: binding?.deadlineAt == null ? undefined : binding.deadlineAt - startWall,
      inputChars: wire.messages.reduce((n, message) => n + message.content.length, 0),
      taskKind: input.task?.kind,
      channel: input.task?.channel,
      trigger: input.task?.trigger,
      requestTask: binding?.requestTask,
      requestId: binding?.requestId,
      systemChars: wire.messages[0]?.content.length ?? 0,
      userChars: wire.messages[1]?.content.length ?? 0,
      reasoningEffort: wire.reasoning_effort ?? null,
      durationMs: 0,
      httpStatus: null,
      output: null,
      usage: null,
      error: null,
    };
    playerCalls.push(record);
    try {
      const res = await playerFetchInner(url, init);
      record.httpStatus = res.status;
      record.durationMs = Math.round(performance.now() - t0);
      return {
        ok: res.ok,
        status: res.status,
        json: async () => {
          try {
            const data = await res.json() as any;
            record.usage = usageOf(data?.usage);
            const rawContent = data?.choices?.[0]?.message?.content ?? null;
            try { record.output = rawContent ? JSON.parse(rawContent) : null; }
            catch { record.output = rawContent; }
            return data;
          } finally {
            record.durationMs = Math.round(performance.now() - t0);
          }
        },
      };
    } catch (e: any) {
      record.error = init.signal.aborted || controller.signal.aborted ? 'aborted' : 'transport';
      record.durationMs = Math.round(performance.now() - t0);
      throw e;
    }
  };

  let runtime: ReturnType<typeof createApplication> | undefined;
  try {
    runtime = createApplication(container, config.cookieName, {
      now,
      manualClock: true,
      random: createTestRandom(plan.seed),
      playerRandom: createTestRandom(plan.seed ^ 0x6ba2a711).next,
      registry,
      recordGame: false,
      logger,
      playerContent: content,
      storytellerFetch,
      onSpeechTrace: collector.trace,
      onDecisionTrace: collector.trace,
      createRoomPlayer: binding => {
        const provider = createRoomPlayerModel({
          now,
          fetch: wrappedPlayerFetch,
          loadCredentials: () => container.aiSettings.credentials(binding.ownerId as AccountId),
          scriptRoleIds: binding.scriptRoleIds,
          scriptRoles: binding.scriptRoles,
          inputCapacityChars: config.inputCapacityChars,
          onTrace: binding.onTrace,
          onRequest: binding.onRequest,
          reserveAttempt: binding.reserveAttempt,
        }, content);
        return {
          speak: (ctx, task, call) => bindingContext.run({ call }, () => provider.speak(ctx, task, call)),
          decide: (ctx, task, call) => bindingContext.run({ call }, () => provider.decide(ctx, task, call)),
        };
      },
    });
    const app = runtime.application;
    app.subscribeChatEvents(ev => { chatLog.push(ev); });
    app.subscribeFailures(f => { failures.push(f.error.code); });

    let reqSeq = 0;
    const req = (actor: ApplicationActor, type: ClientRequest['type'], payload: unknown) =>
      app.request(actor, clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: `diag-${++reqSeq}`, type, payload }));
    const { id: roomId } = await req(owner, 'room.create', {
      title: `诊断-${plan.id}`, roomKey: 'Diag', memberLimit: 15, seatCount: plan.seatCount,
    }) as RoomViewDto;
    const send = (actor: ApplicationActor, type: ClientRequest['type'], payload = {}) => req(actor, type, { roomId, ...payload });
    const command = (type: string, payload = {}, actor = owner) => send(actor, 'game.command', { command: { type, ...payload } });

    // Set spectator visibility while the unseated host still has preparation rights.
    // Every model request continues to use only the authorized seat projection.
    await send(owner, 'room.chooseStoryteller', { kind: 'human' });
    await send(owner, 'room.setVisibility', { visibility: 'storyteller' });
    await send(owner, 'room.chooseStoryteller', { kind: 'ai' });
    let humanActor: ApplicationActor | undefined;
    if (plan.human) {
      humanActor = { id: `human-seat-${plan.human.seat}`, displayName: `${plan.human.seat}号` };
      await send(humanActor, 'room.join', { roomKey: 'Diag' });
      await send(humanActor, 'room.sit', { seat: plan.human.seat });
    }
    const filled = await send(owner, 'room.fillAiSeats') as RoomViewDto;
    const seatByAccount = new Map<string, number>();
    const accountBySeat = new Map<number, string>();
    for (const m of filled.members) {
      if (m.seat !== null) {
        seatByAccount.set(m.accountId, m.seat);
        accountBySeat.set(m.seat, m.accountId);
      }
    }

    await send(owner, 'room.setDeliveryDelay', { minSeconds: 0, maxSeconds: 0 });
    await send(owner, 'room.setScript', {
      script: { id: plan.scriptFullId, name: plan.scriptName, minPlayers: 5, maxPlayers: 15, roles },
    });
    for (const [k, v] of Object.entries(plan.times)) {
      await send(owner, 'room.setTime', { key: k, value: v });
    }
    await send(owner, 'game.start');

    const timeline: any[] = [];
    let journalEpoch = '';
    let journalOffset = 0;
    let publicHead = 0;
    let chatCursor = 0;
    let lastPhase = '';
    const raisedMap = new Map<number, number[]>();

    const drainChat = (view: GameDto) => {
      while (chatCursor < chatLog.length) {
        const ev = chatLog[chatCursor]!;
        const seat = seatByAccount.get(ev.entry.sender.accountId);
        const isHuman = humanActor ? ev.entry.sender.accountId === humanActor.id : false;
        if (ev.channel === 'public' && (!ev.receipt || ev.receipt.accepted)) {
          timeline.push({
            atMs: ev.entry.at - startWall,
            kind: 'speech',
            channel: 'public',
            day: ev.position?.day ?? ev.entry.game?.day ?? view.dayNumber,
            stage: view.dayStage ?? view.phase,
            seat,
            isHuman,
            text: ev.entry.body,
          });
        } else if (ev.channel === 'direct' || ev.channel === 'evil') {
          timeline.push({
            atMs: ev.entry.at - startWall,
            kind: 'private_speech',
            channel: ev.channel,
            day: ev.position?.day ?? ev.entry.game?.day ?? view.dayNumber,
            seat,
            isHuman,
            recipients: ev.recipients.map(r => seatByAccount.get(r)).filter(Boolean),
            text: ev.entry.body,
          });
        }
        chatCursor++;
      }
    };

    const observe = async (view: GameDto) => {
      collector.observe(view);
      if (journalEpoch !== view.journalEpoch) {
        journalEpoch = view.journalEpoch;
        journalOffset = 0;
      }
      let skip = journalOffset === 0 ? publicHead : 0;
      while (journalOffset < view.journalHead) {
        const page = await send(owner, 'session.journal', { afterOffset: journalOffset, epoch: journalEpoch }) as JournalPageDto;
        if (page.epoch !== journalEpoch || !page.entries.length) break;
        for (const entry of page.entries) {
          collector.journal(entry);
          if (entry.audience.kind !== 'public') continue;
          if (skip > 0) { skip--; continue; }
          drainChat(view);
          publicHead++;
          const ev = entry.event;
          if (ev.type === 'nomination.made') {
            timeline.push({ atMs: now() - startWall, kind: 'nomination', day: entry.day, seat: ev.nominator, target: ev.nominee, text: `${ev.nominator}号提名${ev.nominee}号` });
          } else if (ev.type === 'vote.cast' || ev.type === 'vote.handsShown') {
            raisedMap.set(ev.nominee, ev.casts.filter(c => c.inFavor).map(c => c.voter));
          } else if (ev.type === 'vote.settled') {
            const voters = raisedMap.get(ev.nominee) ?? [];
            raisedMap.delete(ev.nominee);
            const result = ev.invalidated ? '提名作废' : ev.tied ? '平票' : ev.result === 'passed' ? '通过' : '未通过';
            timeline.push({ atMs: now() - startWall, kind: 'vote', day: entry.day, seat: ev.nominator, target: ev.nominee, voters, tied: ev.tied, invalidated: ev.invalidated, votes: ev.votes, threshold: ev.threshold, result, text: `${ev.nominee}号获${ev.votes}票(${voters.join('、') || '无'})，门槛${ev.threshold}，${result}` });
          } else if (ev.type === 'execution.resolved') {
            timeline.push({ atMs: now() - startWall, kind: 'execution', day: entry.day, seat: ev.seat, text: `${ev.seat}号被处决` });
          } else if (ev.type === 'life.announced') {
            timeline.push({ atMs: now() - startWall, kind: ev.alive ? 'revive' : 'death', day: entry.day, seat: ev.seat, text: `${ev.seat}号${ev.alive ? '复活' : '死亡'}` });
          }
        }
        journalOffset += page.entries.length;
      }
      const phaseKey = `${view.lifecycle}|D${view.dayNumber}|${view.phase}|${view.dayStage ?? ''}`;
      if (phaseKey !== lastPhase) {
        lastPhase = phaseKey;
        timeline.push({ atMs: now() - startWall, kind: 'phase', day: view.dayNumber, phase: view.phase, stage: view.dayStage ?? view.lifecycle, deadlineMs: view.phaseDeadline == null ? undefined : view.phaseDeadline - startWall, text: `D${view.dayNumber} ${view.phase}/${view.dayStage ?? view.lifecycle}` });
      }
      drainChat(view);
    };

    const humanSpokenOpeningDays = new Set<number>();
    const humanSpokenDebateKeys = new Set<string>();
    const humanVotedIds = new Set<string>();
    const humanNominatedDays = new Set<number>();
    let humanLastChatAt = now();
    let humanChatDay = -1;
    let humanLastSeenPublicCount = 0;
    let humanLastSeenDirectCount = 0;
    let humanBusy = false;

    const humanPrivateNotes: string[] = [];
    const humanPending = new Set<Promise<void>>();
    function launch(action: () => Promise<void>, busy = true) {
      if (busy) humanBusy = true;
      const pending = action().catch(() => { warnings.push('human-action'); }).finally(() => {
        if (busy) humanBusy = false;
        humanPending.delete(pending);
      });
      humanPending.add(pending);
    }
    let humanJournalEpoch = '';
    let humanJournalOffset = 0;

    const readHumanNotes = async (hView: GameDto) => {
      if (!humanActor || !plan.human) return;
      if (humanJournalEpoch !== hView.journalEpoch) {
        humanJournalEpoch = hView.journalEpoch;
        humanJournalOffset = 0;
      }
      while (humanJournalOffset < hView.journalHead) {
        const page = await send(humanActor, 'session.journal', { afterOffset: humanJournalOffset, epoch: humanJournalEpoch }) as JournalPageDto;
        if (page.epoch !== humanJournalEpoch || !page.entries.length) break;
        for (const entry of page.entries) {
          if (entry.audience.kind === 'seat' && entry.audience.seat === plan.human.seat) {
            humanPrivateNotes.push(`D${entry.day} ${entry.phase}: ${renderJournalEntry(entry)}`);
          }
        }
        humanJournalOffset += page.entries.length;
      }
    };

    const driveHuman = async () => {
      const spec = plan.human, actor = humanActor;
      if (!spec || !actor) return;
      const hView = (await app.snapshot(actor, roomId)).game;
      if (!hView?.self || hView.lifecycle === 'ended') return;
      await readHumanNotes(hView);
      const day = hView.dayNumber, mySeat = spec.seat;
      const me = hView.players.find(p => p.seat === mySeat);
      const speeches = timeline.filter(e => e.kind === 'speech');
      const recent = (rows: typeof timeline) => rows.map(e => ({
        seat: e.seat, name: e.seat + '号', text: e.text, channel: e.channel ?? 'public',
      }));
      const ask = (situation: string, rows = speeches.slice(-12), signal = controller.signal) =>
        generateHumanReply(humanGateway, spec, hView, humanPrivateNotes, recent(rows), situation, signal);
      if (hView.phase === 'day' && hView.dayStage === 'chat' && humanChatDay !== day) {
        humanChatDay = day;
        humanLastSeenPublicCount = 0;
        humanLastChatAt = now();
      }

      // Vote as soon as this seat receives the ballot. The engine remains busy throughout the vote.
      // A slow chat response must neither block the room clock nor consume the first voter's window.
      const v = hView.voting;
      if (v && !v.writePaused && !humanVotedIds.has(v.id)) {
        const orderIndex = v.order.indexOf(mySeat);
        if (orderIndex >= v.cursor && !v.ballots.some(b => b.seat === mySeat && b.counted)) {
          humanVotedIds.add(v.id);
          const row: HumanVote = {
            atMs: now() - startWall, day, seat: mySeat, voteId: v.id, orderIndex,
            nominator: v.nominator, nominee: v.nominee, raised: false, useDeadVote: false,
            submitted: false, fallback: false,
          };
          collector.data.humanVotes.push(row);
          launch(async () => {
            try {
              const remaining = v.deadline - now() + (orderIndex - v.cursor) * plan.times.vote * 1000;
              const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1, remaining - 300))]);
              const ans = await ask(`现在正在给 ${v.nominee}号 投票（由${v.nominator}号提名）。决定你举不举手。`,
                speeches.slice(-10), signal);
              if (controller.signal.aborted) return;
              const latest = (await app.snapshot(actor, roomId)).game;
              if (!latest?.voting || latest.voting.id !== v.id || latest.voting.cursor > orderIndex) return;
              row.fallback = ans.vote == null;
              row.raised = ans.vote === true && mySeat !== v.nominee && latest.butlerVote?.unlocked !== false;
              row.useDeadVote = row.raised && !me?.alive;
              await send(actor, 'vote.set', { voteId: v.id, raised: row.raised, useDeadVote: row.useDeadVote });
              row.submitted = true;
            } finally { row.finishedAtMs = now() - startWall; }
          }, false);
        }
      }
      if (v) return;

      const grant = hView.grimoire;
      if (grant?.id && grant.actorSeat === mySeat) {
        if (grant.state === 'viewing' && grant.players) {
          humanPrivateNotes.push('我查看到的魔典：' + grant.players.map(p => p.seat + '号' + p.role).join('、'));
        }
        try { await send(actor, grant.state === 'viewing' ? 'grimoire.finish' : 'grimoire.open', { grantId: grant.id }); }
        catch { warnings.push('human-grimoire'); }
        return;
      }
      for (const dec of hView.decisions.filter(d => d.kind === 'choose' && d.canAnswer)) {
        try { await send(actor, 'decision.answer', { decisionId: dec.id, answer: answerFallbackDecision(dec) }); }
        catch { warnings.push('human-choice'); }
      }
      // dayStage can still be 'chat' at night. Keep night actions above, but never start a daytime conversation there.
      if (hView.phase !== 'day' || hView.busy || humanBusy) return;

      const say = (situation: string, rows = speeches.slice(-12), peerId?: string) => {
        launch(async () => {
          const answer = await ask(situation, rows);
          const body = answer.say?.trim().slice(0, 120);
          if (!body || controller.signal.aborted) return;
          const latest = (await app.snapshot(actor, roomId)).game;
          if (!latest || latest.dayNumber !== day || latest.phase !== hView.phase || latest.dayStage !== hView.dayStage
            || latest.pendingNomination?.nominee !== hView.pendingNomination?.nominee) return;
          if (peerId) await send(actor, 'chat.send', { channel: 'direct', to: peerId, body });
          else {
            await send(actor, 'chat.send', { channel: 'public', body });
            humanLastChatAt = now();
          }
        });
      };
      const nom = hView.pendingNomination;
      if (hView.dayStage === 'debate' && nom) {
        const key = `D${day}-${nom.nominator}-${nom.nominee}`;
        if ((nom.nominee === mySeat || nom.nominator === mySeat) && !humanSpokenDebateKeys.has(key)) {
          humanSpokenDebateKeys.add(key);
          say(nom.nominee === mySeat ? `${nom.nominator}号刚刚提名了你！轮到你做辩护发言。`
            : `你刚刚提名了${nom.nominee}号，说明你的提名理由。`);
        }
        return;
      }

      if (hView.dayStage === 'nominations' && !nom && spec.willingToNominate && me?.alive && day >= 1
        && !humanNominatedDays.has(day) && !timeline.some(e => e.kind === 'nomination' && e.day === day)
        && (spec.talkativeness === 'high' || day >= 2)) {
        humanNominatedDays.add(day);
        launch(async () => {
          const ans = await ask('现在开放提名。如果你有想提名的人，返回 {"nominate":座号}，不想提返回 {"nominate":null}。');
          const nominee = ans.nominate;
          if (!nominee || nominee === mySeat || nominee < 1 || nominee > plan.seatCount || controller.signal.aborted) return;
          const latest = (await app.snapshot(actor, roomId)).game;
          if (latest?.dayNumber === day && latest.dayStage === 'nominations' && !latest.pendingNomination
            && latest.nominations.length === 0) await command('nominate', { nominee }, actor);
        });
        return;
      }

      if (hView.dayStage === 'chat') {
        const pub = speeches.filter(e => e.day === day);
        const minGap = spec.talkativeness === 'high' ? 14_000 : spec.talkativeness === 'medium' ? 22_000 : 32_000;
        if (!humanSpokenOpeningDays.has(day) && canOpenHumanChat(hView, pub.length, now() - humanLastChatAt)) {
          humanSpokenOpeningDays.add(day);
          humanLastSeenPublicCount = pub.length;
          say(day === 1 ? '第1天自由讨论刚开始，按你的真人性格说一句开场白（可以轻松点或先观望）。'
            : `第${day}天自由讨论开始了，结合昨晚死讯和目前局势说一句你的真实想法。`, pub.slice(-10));
          return;
        }
        const mentionedMe = pub.slice(humanLastSeenPublicCount).some(e => !e.isHuman && mentionsSeat(e.text, mySeat));
        if (mentionedMe && now() - humanLastChatAt >= minGap) {
          humanLastSeenPublicCount = pub.length;
          say('刚才有AI点名提到了你，按你的真人性格自然回一句（可以回应、反问、吐槽或拒绝立刻交牌）。', pub.slice(-12));
          return;
        }
      }
      const direct = timeline.filter(e => e.kind === 'private_speech' && e.channel === 'direct'
        && !e.isHuman && e.recipients?.includes(mySeat));
      if (direct.length > humanLastSeenDirectCount) {
        humanLastSeenDirectCount = direct.length;
        const whisper = direct.at(-1)!;
        const peerId = accountBySeat.get(whisper.seat);
        if (peerId) say(`${whisper.seat}号给你发了一条私聊：“${whisper.text}”。简短回一句私聊。`, [whisper], peerId);
      }
    };

    let lastLogAt = Date.now();
    let lastProgressAt = Date.now();
    let lastProgressSig = '';
    let finalView: GameDto | undefined;

    while (true) {
      const snap = await app.snapshot(owner, roomId);
      const view = snap.game!;
      finalView = view;
      await observe(view);

      const progSig = `${view.dayNumber}|${view.phase}|${view.dayStage}|${totalCalls}|${timeline.length}`;
      if (progSig !== lastProgressSig) {
        lastProgressSig = progSig;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 180_000) {
        console.log(`  [${plan.id}] STALL detected at ${progSig}, busy=${view.busy}, op=${view.operation}, pendingDecs=${view.decisions.length}`);
        stopReason ||= 'stalled';
        break;
      }

      if (view.verdict && view.lifecycle === 'ended') { stopReason ||= 'outcome'; break; }
      if (view.storytellerControl?.status === 'failed') { stopReason ||= 'storyteller-failed'; break; }
      if (view.lifecycle === 'failed' || failures.length) { stopReason ||= 'room-failed'; break; }
      if (view.dayNumber > plan.maxDay) { stopReason ||= 'day-limit'; break; }
      if (controller.signal.aborted) { stopReason ||= 'wall-limit'; break; }
      if (stopReason) break;

      await driveHuman();
      await runtime.tick();
      await delay(250);

      if (Date.now() - lastLogAt > 30_000) {
        lastLogAt = Date.now();
        const speeches = timeline.filter(e => e.kind === 'speech').length;
        console.log(`  [${plan.id}] D${view.dayNumber} ${view.phase}/${view.dayStage ?? view.lifecycle} speeches=${speeches} calls=${totalCalls} elapsed=${Math.round((Date.now() - startedAt) / 1000)}s`);
      }
    }

    // Close the in-flight work before serializing: disposal can emit terminal audit records.
    controller.abort();
    await Promise.allSettled(humanPending);
    await runtime.dispose();
    const trueRoles = collector.data.roleHistory.at(-1)?.players ?? [];

    const result = {
      plan,
      model: MODEL,
      ...collector.data,
      requests,
      status: stopReason === 'outcome' ? 'completed' : 'stopped',
      stopReason,
      verdict: finalView?.verdict ?? null,
      days: finalView?.dayNumber ?? 0,
      elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      usage: {
        totalCalls, failedCalls, transmissions,
        inputTokens: totalInput, outputTokens: totalOutput, cachedInputTokens: totalCached, cachedTokens: totalCached,
        usageSamples: requests.filter(r => r.usage).length,
        cacheSamples: requests.filter(r => r.usage?.cachedInputTokens != null).length,
      },
      trueRoles,
      warnings: warnings.slice(0, 30),
      failures,
      timeline,
      playerCalls,
    };
    fs.writeFileSync(outPath, JSON.stringify(result, redact, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    console.log(`[DONE] ${plan.id} status=${result.status} reason=${stopReason} verdict=${result.verdict?.winner ?? 'none'} days=${result.days} speeches=${timeline.filter(e => e.kind === 'speech').length} calls=${totalCalls} tokens=${totalInput} cached=${totalCached} (${result.elapsedSec}s)`);
    return result;
  } finally {
    clearTimeout(wallTimer);
    controller.abort();
    try { await runtime?.dispose(); } catch {}
    try { await container.close(); } catch {}
  }
}

// Defense in depth for unexpected model fields. No headers, URL, provider profile,
// raw exception text, token-bearing settings or private observer credentials are collected.
function redact(key: string, value: unknown) {
  if (/^(?:authorization|cookie|set-cookie|api[_-]?key|password|secret|access[_-]?token|refresh[_-]?token|headers|credentials)$/i.test(key)) return undefined;
  if (typeof value !== 'string') return value;
  return value.replace(/\b(?:Bearer\s+\S+|sk-[a-z0-9_-]{12,}|(?:api[_-]?key|password|authorization|secret)\s*[:=]\s*[^,\s]+)/gi, '[redacted]');
}

async function main(args: string[]) {
  const fail = (message: string) => { console.error(message); process.exitCode = 1; };
  const check = args.includes('--check');
  const concurrency = Number(args.find(a => a.startsWith('--concurrency='))?.slice('--concurrency='.length) ?? 1);
  const outDir = args.find(a => a.startsWith('--out-dir='))?.slice('--out-dir='.length);
  const fileName = args.find(a => a.startsWith('--out='))?.slice('--out='.length);
  const ids = args.filter(a => !a.startsWith('--'));
  const selected = ids.map(id => PLANS.find(plan => plan.id === id || plan.id.slice(0, 2) === id.padStart(2, '0')));
  if (args.some(arg => arg.startsWith('--') && !/^--(?:check$|secure-dns$|concurrency=|out-dir=|out=)/.test(arg))
    || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > PLANS.length || selected.includes(undefined)
    || outDir === '' || (fileName != null && (selected.length !== 1 || !/^[\w.-]+\.json$/i.test(fileName)))) {
    return fail('Usage: run-diag.ts [--check] [--secure-dns] [--out-dir=DIR] [--concurrency=1..9] [--out=FILE.json] [01 02 ... 09]');
  }
  const queue = ids.length ? [...new Set(selected as GamePlan[])] : [...PLANS].sort((a, b) => b.maxWallMs - a.maxWallMs);
  const destination = outDir ? path.resolve(outDir)
    : path.resolve(import.meta.dirname, '../m4', new Date().toISOString().replaceAll(':', '-'), 'raw');
  if (path.relative(OLD_RAW, destination) === '') return fail('Refusing to write into the baseline raw directory.');
  const output = (plan: GamePlan) => path.join(destination, fileName ?? plan.id + '.json');
  if (queue.some(plan => fs.existsSync(output(plan)))) return fail('Output already exists. Choose a new --out-dir.');
  if (check) {
    for (const plan of queue) console.log('OK:', plan.id, resolveScriptRoles(plan.scriptId).length, 'roles');
    console.log('No requests sent. Configuration:',
      profileFor(createProviders(STORE_DIR)) ? 'gpt-6-luna available' : 'gpt-6-luna unavailable');
    return;
  }
  if (!profileFor(createProviders(STORE_DIR))) return fail('No priced gpt-6-luna profile for the official endpoint.');
  fs.mkdirSync(destination, { recursive: true });
  console.log('Running', queue.length, 'games, concurrency', concurrency, 'output', redact('', destination));
  let idx = 0;
  async function worker() {
    while (idx < queue.length) {
      const plan = queue[idx++]!;
      try {
        const result = await runSingleGame(plan, output(plan));
        if (result.status !== 'completed') process.exitCode = 1;
      } catch {
        console.error('[ERROR]', plan.id, 'simulation failed. No provider details logged.');
        process.exitCode = 1;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  console.log('ALL SELECTED GAMES FINISHED.');
}

await main(process.argv.slice(2)).catch(() => {
  console.error('Diagnostic setup failed. Check local profile and output directory.');
  process.exitCode = 1;
});
