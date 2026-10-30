#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import {
  createDecisionGateway,
  createGameEngine,
  projectGameView,
  type Command,
  type DecisionId,
  type GameEngine,
  type GameId,
  type GameState,
  type GameView,
  type PendingDecision,
  type PlayerRef,
  type RandomSource,
  type StartGameRequest,
  type Team,
} from '@ticktale/core';
import {
  createCharacterRegistry,
  officialCharacters,
} from '../src/index.js';

/**
 * 本地手玩入口：洗衣妇 / 图书管理员 / 调查员 / 投毒者 / 小恶魔凑成 5 人局。
 *
 * 说书人裁定由 `choosePlayer` 决策点开给终端，输入座位号完成选择；投毒者与
 * 小恶魔的选择在夜晚由对应座位的玩家回答。小恶魔自杀时，说书人会收到一条
 * 挑接任爪牙的决策。
 */

const TEAM_LABEL: Readonly<Record<Team, string>> = {
  townsfolk: '镇民',
  outsider: '外来者',
  minion: '爪牙',
  demon: '恶魔',
  traveler: '旅行者',
  fabled: '传奇',
};

const SEAT_LABEL: Readonly<Record<number, string>> = {
  1: '洗衣妇',
  2: '图书管理员',
  3: '调查员',
  4: '投毒者',
  5: '小恶魔',
};

function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (minInclusive: number, maxExclusive: number): number =>
    minInclusive + Math.floor(next() * (maxExclusive - minInclusive));
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new Error('cannot pick from an empty list');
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
  return { next, int, pick, shuffle };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

function startRequest(seed: number): StartGameRequest {
  return {
    gameId: `play-${seed}` as GameId,
    script: {
      roles: [
        'washerwoman',
        'librarian',
        'investigator',
        'poisoner',
        'imp',
      ],
      minPlayers: 5,
      maxPlayers: 5,
    },
    seats: [
      { seat: 1, role: 'washerwoman' },
      { seat: 2, role: 'librarian' },
      { seat: 3, role: 'investigator' },
      { seat: 4, role: 'poisoner' },
      { seat: 5, role: 'imp' },
    ],
    options: { spectatorVisibility: 'public' },
  };
}

function describeDecision(decision: PendingDecision): string {
  const question = decision.question as
    | {
        readonly type?: string;
        readonly prompt?: string;
        readonly candidates?: readonly PlayerRef[];
        readonly count?: { readonly min: number; readonly max: number };
        readonly seat?: number;
        readonly nominee?: PlayerRef;
      }
    | undefined;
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
      const roles = (question.candidates as readonly { id: string }[] | undefined)
        ?.map((role) => role.id)
        .join(', ');
      return `${question.prompt ?? '选择角色'}\n  候选：${roles ?? '无'}\n  → answer ${decision.id} 角色id`;
    }
    case 'registerPlayer':
    case 'freeform':
      return `${question.prompt ?? question.type}\n  → answer ${decision.id} <JSON>`;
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
      lines.push(
        `  座位 ${player.seat}  ${player.alive ? '存活' : '死亡'}  ${player.role} (${player.alignment})` +
          `${status.length > 0 ? `  [${status.join('/')}]` : ''}  票:${player.votes}`,
      );
    }
  } else {
    for (const player of view.players) {
      lines.push(`  座位 ${player.seat}  ${player.alive ? '存活' : '死亡'}`);
    }
  }
  if (view.kind === 'player') {
    lines.push(
      `  自己：${view.self.identity ? `${view.self.identity.role} (${view.self.identity.alignment})` : '未知'}`,
    );
  }
  if (view.log.length > 0) {
    lines.push('  日志：');
    for (const entry of view.log) {
      const scope =
        entry.visibility.scope === 'player'
          ? `座位${entry.visibility.seat}`
          : entry.visibility.scope;
      lines.push(
        `    #${entry.seq} 第${entry.day}天 ${entry.phase} ${entry.type} [${scope}] ${JSON.stringify(entry.data)}`,
      );
    }
  }
  return lines.join('\n');
}

function createRepl(seed: number) {
  const registry = createCharacterRegistry([...officialCharacters]);
  const gateway = createDecisionGateway({
    onOpened: (decision) => {
      console.log(`\n[决策 ${decision.id}] ${describeDecision(decision)}`);
    },
  });
  const engine: GameEngine = createGameEngine({
    registry,
    gateway,
    random: seededRandom(seed),
  });

  let inFlight: Promise<unknown> | null = null;

  const roleOf = (state: GameState, seat: number): string | undefined =>
    state.players.find((player) => player.seat === seat)?.role;

  const teamOf = (role: string): Team | undefined => registry.get(role)?.team;

  const playerKnowledge = (state: GameState) =>
    new Map(
      state.players.map((player) => [
        player.seat,
        { role: player.role, alignment: player.alignment },
      ]),
    );

  const check = (state: GameState): void => {
    const learns = state.log.entries.filter(
      (entry) => entry.type === 'learn' && entry.visibility.scope === 'player',
    );
    if (learns.length === 0) {
      console.log('还没有 learn 记录。');
      return;
    }
    for (const entry of learns) {
      if (entry.visibility.scope !== 'player') continue;
      const seat = entry.visibility.seat;
      const info = entry.data;
      const type = String(info.type);
      if (type === 'twoPlayersOneRole') {
        const players = (info.players ?? []) as readonly PlayerRef[];
        const role = String(info.role);
        const holders = players.filter(
          (player) => roleOf(state, player.seat) === role,
        );
        const excludesSelf = players.every((player) => player.seat !== seat);
        const ok = players.length === 2 && holders.length >= 1 && excludesSelf;
        console.log(
          `${ok ? 'PASS' : 'FAIL'} 座位${seat}：「${role}」；座位 ${players
            .map((player) => player.seat)
            .join('/')} 中真实持有者 ${holders.map((player) => player.seat).join('/') || '无'}`,
        );
        console.log(
          `       真实角色：${players
            .map((player) => `${player.seat}=${roleOf(state, player.seat) ?? '?'}`)
            .join('，')}`,
        );
        continue;
      }
      const absentTeam =
        type === 'noTownsfolk'
          ? 'townsfolk'
          : type === 'noOutsiders'
            ? 'outsider'
            : type === 'noMinions'
              ? 'minion'
              : undefined;
      if (absentTeam) {
        const others = state.players.filter(
          (player) =>
            player.seat !== seat && teamOf(player.role) === absentTeam,
        );
        const ok = others.length === 0;
        console.log(
          `${ok ? 'PASS' : 'FAIL'} 座位${seat}：报告没有${TEAM_LABEL[absentTeam]}；实际${
            others.length === 0
              ? '确实没有'
              : `有 ${others.map((player) => player.seat).join('/')}`
          }`,
        );
        continue;
      }
      console.log(`SKIP 座位${seat}：未知信息类型 ${type}`);
    }
    console.log('（醉/毒假信息故意不满足真值，check 会显示 FAIL。）');
  };

  const launch = (
    label: string,
    operation: () => Promise<unknown>,
    render: (result: unknown) => void,
  ): void => {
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
    launch(
      command.type,
      () => engine.dispatch(command),
      (result) => {
        const outcome = result as {
          ended: boolean;
          checkpoints: readonly unknown[];
          logSeq: { from: number; to: number } | null;
          nomination?: unknown;
        };
        console.log(
          `[${command.type}] 结束=${outcome.ended} 检查点=${outcome.checkpoints.length} 日志=${
            outcome.logSeq ? `${outcome.logSeq.from}..${outcome.logSeq.to}` : '无'
          }`,
        );
        if (outcome.nomination !== undefined) {
          console.log(JSON.stringify(outcome.nomination));
        }
      },
    );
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
    const question = decision.question as { readonly type?: string } | undefined;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
    if (question?.type === 'choosePlayer' && !Array.isArray(value)) {
      value = [value];
    }
    try {
      gateway.answer(id as DecisionId, value);
      console.log(`已注入 ${id}`);
    } catch (error) {
      console.log(`注入失败：${messageOf(error)}`);
    }
  };

  const show = (target: string | undefined): void => {
    let state: GameState;
    try {
      state = engine.state;
    } catch (error) {
      console.log(`还没有可投影的状态：${messageOf(error)}`);
      return;
    }
    try {
      const viewer =
        target === undefined || target === 'st'
          ? ({ kind: 'storyteller' } as const)
          : target === 'public'
            ? ({ kind: 'spectator' } as const)
            : ({ kind: 'player', seat: Number(target) } as const);
      console.log(
        renderView(
          projectGameView(state, viewer, { playerKnowledge: playerKnowledge(state) }),
        ),
      );
    } catch (error) {
      console.log(`投影失败：${messageOf(error)}`);
    }
  };

  const help = (): void => {
    console.log(
      [
        '命令：',
        '  view [st|public|座位]   查看说书人 / 公开 / 某座位视图',
        '  check                   核对已收到的 learn 信息是否成立',
        '  pending                 列出挂起中的决策',
        '  answer <id> <答案>      注入决策答案（选人可直接写座位号）',
        '  abandon <id>            放弃决策（投票即弃权）',
        '  day | night             进入白天 / 夜晚',
        '  endday                  说书人结束白天（结算处决与 onDusk）',
        '  nominate <提名者> <被提名者>',
        '  end                     说书人结束提名',
        '  claim <座位> <文本>     公开声明',
        '  kill <座位>             说书人下刀',
        '  force <good|evil> <原因> 强制结束',
        '  quit',
      ].join('\n'),
    );
  };

  const run = async (): Promise<void> => {
    console.log(`TickTale 手玩局（seed=${seed}）`);
    console.log(
      `座位：${Object.entries(SEAT_LABEL)
        .map(([seat, label]) => `${seat}=${label}`)
        .join('  ')}`,
    );
    console.log('首夜开始；输入 help 查看命令。\n');
    launch(
      'start',
      () => engine.start(startRequest(seed)),
      () => {
        console.log('首夜结束，对局进行中。');
        show('st');
        check(engine.state);
      },
    );

    const rl = createInterface({ input: stdin, output: stdout });
    try {
      for (;;) {
        const line = await rl.question(inFlight ? '⏳ ' : '> ');
        const [name, ...args] = line.trim().split(/\s+/);
        if (!name) continue;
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
            } catch (error) {
              console.log(`还没有可检查的对局：${messageOf(error)}`);
            }
            break;
          case 'pending': {
            const pending = gateway.pending();
            if (pending.length === 0) console.log('没有挂起中的决策。');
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
            } catch (error) {
              console.log(`放弃失败：${messageOf(error)}`);
            }
            break;
          }
          case 'day':
            dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } });
            break;
          case 'endday':
            dispatch({ type: 'endDay', actor: { kind: 'storyteller' } });
            break;
          case 'night':
            dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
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
              actor: { kind: 'player', seat: nominator },
              nominee,
            });
            break;
          }
          case 'end':
            dispatch({ type: 'endNominations', actor: { kind: 'storyteller' } });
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
              actor: { kind: 'player', seat },
              claim: { type: 'statement', text },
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
              actor: { kind: 'storyteller' },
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
              actor: { kind: 'storyteller' },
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
    } finally {
      rl.close();
    }
  };

  return { run };
}

const seed = Number(process.argv[2] ?? 1);
if (!Number.isSafeInteger(seed)) {
  console.error('seed 必须是整数');
  process.exit(1);
}

await createRepl(seed).run();
