#!/usr/bin/env node
import { parseTypedDecisionInput, typedDecisionInputHint } from './decision-input.js';
import { assertDeliveryDelay, createDeliveryClock } from '../../room/src/delivery-clock.js';
import { createInterface } from 'node:readline/promises';
import type { Interface as ReadlineInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { baseSetupComposition, createDecisionGateway, createGameEngine, projectGameView, SETUP_TEAMS, validateSetup, type CharacterRegistry, type Command, type DecisionId, type GameEngine, type GameId, type GameState, type GameView, type PendingDecision, type PlayerKnownIdentity, type PlayerRef, type RandomSource, type RoleId, type StartGameRequest, type StartGameSeat, type Team, } from '@ticktale/core';
import { characterId, characterName, createCharacterRegistry, officialCharacters, } from '../src/index.js';
/**
* 本地手玩入口：开局前自选人数与每个座位的角色（默认按配比填一份合法阵容）。
*
* 说书人裁定由 `choosePlayer` / `chooseRole` 决策点开给终端，输入座位号或
* 角色 id 完成选择；投毒者与小恶魔的选择在夜晚由对应座位的玩家回答。
* 小恶魔自杀时，说书人会收到一条挑接任爪牙的决策。阵容里有酒鬼时，发牌
* 阶段会先开一条「挑选伪装镇民」的说书人决策，再进首夜。
*/
const TEAM_LABEL: Readonly<Record<Team, string>> = {
  townsfolk: '镇民',
  outsider: '外来者',
  minion: '爪牙',
  demon: '恶魔',
  traveler: '旅行者',
  fabled: '传奇',
};
/** 各阵营的默认座位角色，按顺序取用；不够时退回该阵营已注册的角色。 */
const PREFERRED_LINEUP: Readonly<Record<(typeof SETUP_TEAMS)[number], readonly RoleId[]>> = {
  townsfolk: ['washerwoman', 'librarian', 'investigator'],
  outsider: ['drunk'],
  minion: ['poisoner'],
  demon: ['imp'],
};
const registry: CharacterRegistry = createCharacterRegistry([...officialCharacters]);
function roleLabel(role: RoleId): string {
  return characterName(role) ?? role;
}
function roleCatalog(): string {
  return officialCharacters
    .map((plugin) => `${plugin.id}=${roleLabel(plugin.id)}（${TEAM_LABEL[plugin.team]}）`)
    .join('\n');
}
/** 当前角色清单能配出来的基础人数（5～15）。 */
function supportedPlayerCounts(): readonly number[] {
  const counts: number[] = [];
  for (let count = 5; count <= 15; count += 1) {
    const composition = baseSetupComposition(count);
    if (!composition)
      continue;
    const enough = SETUP_TEAMS.every((team) => officialCharacters.filter((plugin) => plugin.team === team).length >=
      composition[team]);
    if (enough)
      counts.push(count);
  }
  return counts;
}
function defaultLineup(count: number): readonly RoleId[] | undefined {
  const composition = baseSetupComposition(count);
  if (!composition)
    return undefined;
  const lineup: RoleId[] = [];
  for (const team of SETUP_TEAMS) {
    const registered = officialCharacters
      .filter((plugin) => plugin.team === team)
      .map((plugin) => plugin.id);
    for (let index = 0; index < composition[team]; index += 1) {
      const role = PREFERRED_LINEUP[team][index] ?? registered[index];
      if (role === undefined)
        return undefined;
      lineup.push(role);
    }
  }
  return lineup;
}
function resolveRole(input: string): RoleId | undefined {
  if (officialCharacters.some((plugin) => plugin.id === input))
    return input;
  return characterId(input);
}
/**
* 交互式开局配置：先选人数，再逐座位选角色。回车采用默认阵容，`?` 列出
* 角色。整份座位表交给 core 的 `validateSetup` 校验，不合法就整份重选。
*/
async function selectSeats(rl: ReadlineInterface, supported: readonly number[]): Promise<readonly StartGameSeat[] | null> {
  const fallbackCount = supported.includes(6) ? 6 : supported.at(-1);
  if (fallbackCount === undefined) {
    console.log('当前角色清单不足以配出任何基础人数。');
    return null;
  }
  for (;;) {
    const countAnswer = (await rl.question(`人数（${supported.join('/')}，回车=${fallbackCount}）：`)).trim();
    const count = countAnswer === '' ? fallbackCount : Number(countAnswer);
    const lineup = Number.isSafeInteger(count) ? defaultLineup(count) : undefined;
    if (!lineup || !supported.includes(count)) {
      console.log(`可用人数：${supported.join('/')}`);
      continue;
    }
    const roles: RoleId[] = [];
    for (let seat = 1; seat <= count; seat += 1) {
      const fallback = lineup[seat - 1]!;
      for (;;) {
        const answer = (await rl.question(`座位 ${seat} [${roleLabel(fallback)}]（回车=默认，? 列出角色）：`)).trim();
        if (answer === '?') {
          console.log(roleCatalog());
          continue;
        }
        const role = answer === '' ? fallback : resolveRole(answer);
        if (!role) {
          console.log(`没有角色 ${answer}`);
          continue;
        }
        roles.push(role);
        break;
      }
    }
    const seats: readonly StartGameSeat[] = roles.map((role, index) => ({
      seat: index + 1,
      role,
    }));
    const validation = validateSetup({
      script: {
        roles: officialCharacters.map((plugin) => plugin.id),
        minPlayers: count,
        maxPlayers: count,
      },
      seats,
    }, {
      registry
    });
    if (validation.ok)
      return seats;
    console.log('开局配置不合法：');
    for (const issue of validation.issues) {
      const seat = issue.seat === undefined ? '' : `座位 ${issue.seat}：`;
      console.log(`  [${issue.code}] ${seat}${issue.message}`);
    }
    const retry = (await rl.question('重新选择？[Y/n]：')).trim().toLowerCase();
    if (retry === 'n' || retry === 'no')
      return null;
  }
}
function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (minInclusive: number, maxExclusive: number): number => minInclusive + Math.floor(next() * (maxExclusive - minInclusive));
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0)
      throw new Error('cannot pick from an empty list');
    return items[int(0, items.length)]!;
  };
  const shuffle = <T>(items: readonly T[]): readonly T[] => {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const other = int(0, index + 1);
      [copy[index], copy[other]] = [copy[other]!, copy[index]!];
    }
    return copy;
  };
  return {
    next, int, pick, shuffle
  };
}
function messageOf(error: unknown): string {
  if (error instanceof Error)
    return `${error.name}: ${error.message}`;
  return String(error);
}
function startRequest(seed: number, seats: readonly StartGameSeat[]): StartGameRequest {
  return {
    gameId: `play-${seed}` as GameId,
    script: {
      roles: officialCharacters.map((plugin) => plugin.id),
      minPlayers: seats.length,
      maxPlayers: seats.length,
    },
    seats: [...seats],
    options: {
      spectatorVisibility: 'public'
    },
  };
}
function describeDecision(decision: PendingDecision): string {
  const question = decision.question as {
    readonly type?: string;
    readonly prompt?: string;
    readonly candidates?: readonly PlayerRef[];
    readonly count?: {
      readonly min: number;
      readonly max: number;
    };
    readonly seat?: number;
    readonly nominee?: PlayerRef;
  } | undefined;
  switch (question?.type) {
    case 'choosePlayer': {
      const seats = (question.candidates ?? []).map((player) => player.seat).join(', ');
      const count = question.count;
      return [
        question.prompt ?? '选择玩家',
        `  候选：${seats || '无'}`,
        `  选择 ${count?.min ?? 1} 名 → answer ${decision.id} [座位]`,
      ].join('\n');
    }
    case 'vote':
      return [
        `座位 ${decision.ownerSeat ?? '?'} 投票：${question.prompt ?? ''}`,
        `  赞成 → answer ${decision.id} inFavor；不投 → abandon ${decision.id}`,
      ].join('\n');
    case 'chooseRole': {
      const roles = (question.candidates as readonly {
        id: string;
      }[] | undefined)
        ?.map((role) => `${role.id}=${roleLabel(role.id)}`)
        .join(', ');
      return `${question.prompt ?? '选择角色'}\n  候选：${roles ?? '无'}\n  → answer ${decision.id} 角色id`;
    }
    case 'registerPlayer':
    case 'freeform':
      return `${question.prompt ?? question.type}\n  ${typedDecisionInputHint(question as Parameters<typeof typedDecisionInputHint>[0])}\n  → answer ${decision.id} <答案>`;
    default:
      return JSON.stringify(question);
  }
}
function renderView(view: GameView): string {
  const lines: string[] = [
    `[${view.kind}] 第 ${view.dayNumber} 天 · ${view.phase === 'night' ? '夜晚' : '白天'} · ${view.status}`,
  ];
  if (view.phase === 'day' && view.dayState.dayEnded) {
    lines.push('  （白天已收尾：等待说书人开夜）');
  }
  if (view.kind === 'storyteller') {
    for (const player of view.players) {
      const status = [
        player.status.drunk ? '醉' : null,
        player.status.poisoned ? '毒' : null,
      ].filter(Boolean);
      lines.push(`  座位 ${player.seat}  ${player.alive ? '存活' : '死亡'}  ${player.role} (${player.alignment})` +
        `${status.length > 0 ? `  [${status.join('/')}]` : ''}  票:${player.votes}`);
    }
  }
  else {
    for (const player of view.players) {
      lines.push(`  座位 ${player.seat}  ${player.alive ? '存活' : '死亡'}`);
    }
  }
  if (view.kind === 'player') {
    lines.push(`  自己：${view.self.identity ? `${view.self.identity.role} (${view.self.identity.alignment})` : '未知'}`);
  }
  if (view.journal.length > 0) {
    lines.push('  日志：');
    for (const entry of view.journal) {
      const scope = entry.audience.kind === 'seat' ? `座位${entry.audience.seat}` : entry.audience.kind;
      lines.push(`    #${entry.seq} 第${entry.day}天 ${entry.phase} ${entry.event.type} [${scope}] ${JSON.stringify(entry.event)}`);
    }
  }
  return lines.join('\n');
}
function createRepl(seed: number) {
  let delivery = createDeliveryClock({ minSeconds: 0, maxSeconds: 0 }, Date.now);
  let published: GameState | undefined;
  const recognitionBatches = new Set<string>();
  const gateway = createDecisionGateway({
    onOpened: (decision) => {
      console.log(`\n[决策 ${decision.id}] ${describeDecision(decision)}`);
    },
  });
  /**
  * 发牌阶段引擎交付的认知身份快照。本 CLI 充当送达方：玩家视图只从这里
  * 取身份，酒鬼拿到的自然是伪装镇民，真实角色不会出现在玩家投影里。
  */
  let dealt: ReadonlyMap<number, PlayerKnownIdentity> = new Map();
  const engine: GameEngine = createGameEngine({
    registry,
    gateway,
    random: seededRandom(seed),
    onDealt: (identities) => {
      dealt = identities;
      published = structuredClone(engine.state);
    },
    beforeInformation: async (seat, message, actionId) => {
      const batch = message.type === 'evilRecognition' && actionId
        ? JSON.stringify([engine.state.gameId, 'recognition', actionId, seat === message.demon.seat ? 'demon' : 'minions']) : undefined;
      if (batch && recognitionBatches.has(batch)) return;
      const batchId = batch ?? JSON.stringify([engine.state.gameId, 'information', actionId ?? 'command',
        engine.state.journal.entries.at(-1)?.seq ?? 0, seat, message]);
      await delivery.wait(batchId);
      if (batch) recognitionBatches.add(batch);
    },
  });
  let inFlight: Promise<unknown> | null = null;
  const check = (state: GameState): void => {
    for (const entry of state.journal.entries) {
      console.log('#' + entry.seq + ' ' + entry.category + ' ' + JSON.stringify(entry.event));
    }
  };
  const launch = (label: string, operation: () => Promise<unknown>, render: (result: unknown) => void): void => {
    if (inFlight) {
      console.log('还有命令在等待决策；先 answer / abandon。');
      return;
    }
    inFlight = operation()
      .then((result) => {
      render(result);
    })
      .catch((error: unknown) => {
      console.log(`[${label}] 失败：${messageOf(error)}`);
    })
      .finally(() => {
      inFlight = null;
    });
  };
  const dispatch = (command: Command): void => {
    launch(command.type, async () => {
      const head = engine.state.journal.entries.length;
      const result = await engine.dispatch(command);
      const publishesResult = ['publicClaim', 'nominate', 'execute', 'enterDay', 'endDay', 'storytellerKill'].includes(command.type)
        || result.ended && command.type !== 'forceEnd';
      if (publishesResult && engine.state.journal.entries.slice(head).some(entry => entry.audience.kind === 'public')) {
        await delivery.wait(JSON.stringify([engine.state.gameId, 'public', command.type, head,
          engine.state.journal.entries.at(-1)?.seq ?? 0]));
      }
      published = structuredClone(engine.state);
      return result;
    }, (result) => {
      const outcome = result as {
        ended: boolean;
        checkpoints: readonly unknown[];
        journalSeq: {
          from: number;
          to: number;
        } | null;
        nomination?: unknown;
      };
      console.log(`[${command.type}] 结束=${outcome.ended} 检查点=${outcome.checkpoints.length} 日志=${outcome.journalSeq ? `${outcome.journalSeq.from}..${outcome.journalSeq.to}` : '无'}`);
      if (outcome.nomination !== undefined) {
        console.log(JSON.stringify(outcome.nomination));
      }
    });
  };
  const answer = (args: readonly string[]): void => {
    const [id, ...rest] = args;
    if (!id) {
      console.log('用法：answer <decisionId> <答案>');
      return;
    }
    const decision = gateway.pending().find((pending) => pending.id === id);
    if (!decision) {
      console.log(`没有挂起中的决策 ${id}`);
      return;
    }
    const raw = rest.join(' ').trim();
    if (raw === '') {
      console.log('缺少答案。');
      return;
    }
    const question = decision.question as { readonly type: string } | undefined;
    let value: unknown;
    try {
      value = question?.type === 'freeform' || question?.type === 'registerPlayer' ? parseTypedDecisionInput(question, raw) : JSON.parse(raw);
    } catch (error) {
      if (question?.type === 'freeform' || question?.type === 'registerPlayer') { console.log(messageOf(error)); return; }
      value = raw;
    }
    if (question?.type === 'choosePlayer' && !Array.isArray(value)) {
      value = [value];
    }
    try {
      gateway.answer(id as DecisionId, value);
      console.log(`已注入 ${id}`);
    }
    catch (error) {
      console.log(`注入失败：${messageOf(error)}`);
    }
  };
  const show = (target: string | undefined): void => {
    let state: GameState;
    try {
      state = engine.state;
    }
    catch (error) {
      console.log(`还没有可投影的状态：${messageOf(error)}`);
      return;
    }
    try {
      const viewer = target === undefined || target === 'st'
        ? ({
          kind: 'storyteller'
        } as const)
        : target === 'public'
          ? ({
            kind: 'spectator'
          } as const)
          : ({
            kind: 'player', seat: Number(target)
          } as const);
      if (viewer.kind !== 'storyteller' && published) {
        const head = published.journal.entries.at(-1)?.seq ?? 0;
        state = { ...published, journal: { ...published.journal, entries: [
          ...published.journal.entries,
          ...state.journal.entries.filter(entry => entry.seq > head && entry.audience.kind === 'seat'),
        ] } };
      }
      const publicAlive = new Map(state.players.map(player => [player.seat, true]));
      for (const entry of state.journal.entries) {
        if (entry.event.type === 'life.announced') publicAlive.set(entry.event.seat, entry.event.alive);
      }
      const playerKnowledge = new Map(dealt);
      for (const entry of state.journal.entries) {
        if (entry.event.type === 'information.received' && entry.event.actualMessage.type === 'identity') {
          const { role, alignment } = entry.event.actualMessage;
          playerKnowledge.set(entry.event.recipientSeat, { role, alignment });
        }
      }
      console.log(renderView(projectGameView(state, viewer, {
        playerKnowledge, publicAlive,
      })));
    }
    catch (error) {
      console.log(`投影失败：${messageOf(error)}`);
    }
  };
  const help = (): void => {
    console.log([
      '命令：',
      '  view [st|public|座位]   查看说书人 / 公开 / 某座位视图',
      '  check                   查看完整的规范日志事件',
      '  pending                 列出挂起中的决策',
      '  answer <id> <答案>      注入决策答案（选人可直接写座位号）',
      '  abandon <id>            放弃决策（投票即弃权）',
      '  day | night             进入白天 / 夜晚',
      '  endday                  说书人结束白天（结算处决与 onDusk）',
      '  execute                 独立处决（白天继续）',
      '  nominate <提名者> <被提名者>',
      '  end                     说书人结束提名',
      '  claim <座位> <文本>     公开声明',
      '  kill <座位>             说书人下刀',
      '  force <good|evil> <原因> 强制结束',
      '  quit',
    ].join('\n'));
  };
  const run = async (): Promise<void> => {
    console.log(`TickTale 手玩局（seed=${seed}）`);
    const rl = createInterface({
      input: stdin, output: stdout
    });
    let deliveryTick: ReturnType<typeof setInterval> | undefined;
    try {
      const seats = await selectSeats(rl, supportedPlayerCounts());
      if (!seats) {
        console.log('已取消开局。');
        return;
      }
      for (;;) {
        const raw = (await rl.question('裁决结果随机延迟（秒），输入 最短 最长 [0 0]：')).trim();
        const values = raw ? raw.split(/\s+/).map(Number) : [0, 0];
        try {
          if (values.length !== 2) throw new Error('请输入两个非负整数秒数');
          const delay = { minSeconds: values[0]!, maxSeconds: values[1]! };
          assertDeliveryDelay(delay);
          delivery = createDeliveryClock(delay, Date.now);
          if (delay.maxSeconds > 0) deliveryTick = setInterval(() => delivery.tick(), 25);
          break;
        } catch (error) { console.log(messageOf(error)); }
      }
      console.log(`座位：${seats
        .map((seat) => `${seat.seat}=${roleLabel(seat.role)}`)
        .join('  ')}`);
      if (seats.some((seat) => seat.role === 'drunk')) {
        console.log('酒鬼：发牌时由说书人选择伪装镇民，之后一直醉酒，能力不会生效。');
      }
      console.log('开始发牌；输入 help 查看命令。\n');
      launch('start', () => engine.start(startRequest(seed, seats)), () => {
        published = structuredClone(engine.state);
        console.log('首夜结束，对局进行中。');
        show('st');
        check(engine.state);
      });
      for (;;) {
        const line = await rl.question(inFlight ? '⏳ ' : '> ');
        const [name, ...args] = line.trim().split(/\s+/);
        if (!name)
          continue;
        switch (name) {
          case 'help':
            help();
            break;
          case 'view':
            show(args[0]);
            break;
          case 'check':
            try {
              check(engine.state);
            }
            catch (error) {
              console.log(`还没有可检查的对局：${messageOf(error)}`);
            }
            break;
          case 'pending': {
            const pending = gateway.pending();
            if (pending.length === 0)
              console.log('没有挂起中的决策。');
            for (const decision of pending) {
              console.log(`[${decision.id}] ${describeDecision(decision)}`);
            }
            break;
          }
          case 'answer':
            answer(args);
            break;
          case 'abandon': {
            const id = args[0];
            if (!id) {
              console.log('用法：abandon <decisionId>');
              break;
            }
            try {
              gateway.abandon(id as DecisionId);
              console.log(`已放弃 ${id}`);
            }
            catch (error) {
              console.log(`放弃失败：${messageOf(error)}`);
            }
            break;
          }
          case 'day':
            dispatch({
              type: 'enterDay', actor: {
                kind: 'storyteller'
              }
            });
            break;
          case 'endday':
            dispatch({
              type: 'endDay', actor: {
                kind: 'storyteller'
              }
            });
            break;
          case 'execute':
            dispatch({
              type: 'execute', actor: {
                kind: 'storyteller'
              }
            });
            break;
          case 'night':
            dispatch({
              type: 'enterNight', actor: {
                kind: 'storyteller'
              }
            });
            break;
          case 'nominate': {
            const nominator = Number(args[0]);
            const nominee = Number(args[1]);
            if (!Number.isSafeInteger(nominator) || !Number.isSafeInteger(nominee)) {
              console.log('用法：nominate <提名者座位> <被提名者座位>');
              break;
            }
            dispatch({
              type: 'nominate',
              actor: {
                kind: 'player', seat: nominator
              },
              nominee,
            });
            break;
          }
          case 'end':
            dispatch({
              type: 'endNominations', actor: {
                kind: 'storyteller'
              }
            });
            break;
          case 'claim': {
            const seat = Number(args[0]);
            const text = args.slice(1).join(' ');
            if (!Number.isSafeInteger(seat) || text === '') {
              console.log('用法：claim <座位> <文本>');
              break;
            }
            dispatch({
              type: 'publicClaim',
              actor: {
                kind: 'player', seat
              },
              claim: {
                type: 'statement', text
              },
            });
            break;
          }
          case 'kill': {
            const target = Number(args[0]);
            if (!Number.isSafeInteger(target)) {
              console.log('用法：kill <座位>');
              break;
            }
            dispatch({
              type: 'storytellerKill',
              actor: {
                kind: 'storyteller'
              },
              target,
            });
            break;
          }
          case 'force': {
            const winner = args[0];
            const reason = args.slice(1).join(' ');
            if ((winner !== 'good' && winner !== 'evil') || reason === '') {
              console.log('用法：force <good|evil> <原因>');
              break;
            }
            dispatch({
              type: 'forceEnd',
              actor: {
                kind: 'storyteller'
              },
              winner,
              reason,
            });
            break;
          }
          case 'quit':
            gateway.close();
            return;
          default:
            console.log(`未知命令 ${name}；输入 help 查看命令。`);
        }
      }
    }
    finally {
      if (deliveryTick) clearInterval(deliveryTick);
      delivery.close();
      gateway.close();
      rl.close();
    }
  };
  return {
    run
  };
}
const seed = Number(process.argv[2] ?? 1);
if (!Number.isSafeInteger(seed)) {
  console.error('seed 必须是整数');
  process.exit(1);
}
await createRepl(seed).run();
