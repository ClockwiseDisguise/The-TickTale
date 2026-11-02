import { z } from 'zod';
import { identifierSchema, roomCodeSchema, visibleTextSchema } from '../schemas/common.js';
import { seatSchema } from './room.js';

export const gamePhaseSchema = z.enum(['night', 'day']);
export const gameStatusSchema = z.enum(['running', 'ended']);
export const alignmentSchema = z.enum(['good', 'evil']);

/** 角色 ID 以后端小写标识为准；协议不引入 core 的品牌类型。 */
export const roleIdSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9_-]*$/);

/**
 * 日志 type 的已知渲染目录。插件仍可写自定义 type —— 条目本身用有界判别符
 * 传输，前端对未知 type 走通用渲染，不因为新增角色而拒绝整份视图。
 */
export const GAME_LOG_TYPES = [
  'dawn', 'dusk', 'nomination', 'vote', 'voteResult', 'execution',
  'death', 'deathAnnounced', 'revival', 'revivalAnnounced',
  'publicClaim', 'learn', 'registration',
] as const;
export const knownGameLogTypeSchema = z.enum(GAME_LOG_TYPES);
export const gameLogTypeSchema = z.string().min(1).max(64).regex(/^[a-z][A-Za-z0-9_-]*$/);

export const gameLogSourceSchema = z.discriminatedUnion('actor', [
  z.strictObject({ actor: z.literal('engine') }),
  z.strictObject({ actor: z.literal('plugin'), seat: seatSchema }),
]);
/**
 * 条目写入时的可见范围，不是接收方应执行的访问控制。
 * 对局封卷后 core 会把全部条目放行给所有查看者，此时公开/玩家视图也会
 * 携带 storyteller 或他人座位的条目；客户端不得按该字段二次过滤。
 */
export const gameLogVisibilitySchema = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('public') }),
  z.strictObject({ scope: z.literal('storyteller') }),
  z.strictObject({ scope: z.literal('player'), seat: seatSchema }),
]);

/**
 * 日志载荷按 `type` 分型，不是命令 DTO 的复用：同一业务概念在两侧形状可以
 * 不同（见 `publicClaimLogDataSchema`）。目前只有 `publicClaim` 有显式载荷
 * schema；其余引擎条目与插件自定义 type 的载荷仍是任意 JSON，消费方按 type
 * 自行解释。
 */
const logDataSchema = z.record(z.string(), z.json());

/** 日志载荷里的玩家引用：core 落账的是 `PlayerRef`，比命令 DTO 的座位号多一个 `alive`。 */
export const logPlayerRefSchema = z.strictObject({ seat: seatSchema, alive: z.boolean() });

/** 日志条目元数据按白名单复制；载荷是 JSON。`visibility` 是写侧来源标签，不是接收方的过滤条件。 */
export const gameLogEntrySchema = z.strictObject({
  seq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  day: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  phase: gamePhaseSchema,
  type: gameLogTypeSchema,
  source: gameLogSourceSchema,
  visibility: gameLogVisibilitySchema,
  data: logDataSchema,
});

/**
 * 一次已走完计票的提名；通过门槛但平票时为 rejected，待处决项另见 dayState。
 *
 * `votes` 是 `passive.voteSettlement` 结算后的最终票数：单票可被改成 0 / -1，
 * 总票数因此可能为负，也可能突破座位数（单票权重可被插件改写）。范围与
 * core 的校验一致 —— 只要求安全整数。
 */
export const nominationRecordSchema = z.strictObject({
  nominator: seatSchema,
  nominee: seatSchema,
  votes: z.number().int(),
  result: z.enum(['passed', 'rejected']),
});

/** forceEnd 与 verdict 共用 128 码点上限，保证合法命令不会产出校验不过的投影。 */
const VERDICT_REASON_MAX = 128;
const verdictReasonSchema = z.string().min(1).refine(
  (value) => [...value].length <= VERDICT_REASON_MAX,
  'invalid verdict reason',
);

export const gameVerdictSchema = z.strictObject({
  winner: alignmentSchema,
  reason: verdictReasonSchema,
});

export const gameDayStateSchema = z.strictObject({
  nominations: z.array(nominationRecordSchema).max(64),
  pendingExecution: seatSchema.nullable(),
  dayEnded: z.boolean(),
}).superRefine((day, ctx) => {
  if (day.pendingExecution !== null && !day.nominations.some(
    (record) => record.nominee === day.pendingExecution && record.result === 'passed',
  )) {
    ctx.addIssue({ code: 'custom', message: 'pending execution does not match a passed nomination' });
  }
});

export const publicPlayerViewSchema = z.strictObject({
  seat: seatSchema,
  alive: z.boolean(),
});

export const playerSelfViewSchema = z.strictObject({
  seat: seatSchema,
  /** 未送达身份时为 null；协议绝不回退到真实角色或阵营。 */
  identity: z.strictObject({ role: roleIdSchema, alignment: alignmentSchema }).nullable(),
});

export const storytellerPlayerViewSchema = z.strictObject({
  seat: seatSchema,
  alive: z.boolean(),
  role: roleIdSchema,
  alignment: alignmentSchema,
  votes: z.union([z.number().int().nonnegative().max(99_999), z.literal('unlimited')]),
  status: z.strictObject({ drunk: z.boolean(), poisoned: z.boolean() }),
});

const gameViewFields = {
  roomId: roomCodeSchema,
  gameId: identifierSchema,
  phase: gamePhaseSchema,
  dayNumber: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: gameStatusSchema,
  verdict: gameVerdictSchema.nullable(),
  dayState: gameDayStateSchema,
  log: z.array(gameLogEntrySchema),
};

interface GameViewForRefinement {
  readonly phase: 'night' | 'day';
  readonly dayNumber: number;
  readonly status: 'running' | 'ended';
  readonly verdict: { readonly winner: 'good' | 'evil'; readonly reason: string } | null;
  readonly log: readonly { readonly seq: number }[];
}

function refineGameView(view: GameViewForRefinement, ctx: z.RefinementCtx): void {
  if ((view.status === 'ended') !== (view.verdict !== null)) {
    ctx.addIssue({ code: 'custom', message: 'game status and verdict must change together' });
  }
  if (view.phase === 'day' && view.dayNumber < 1) {
    ctx.addIssue({ code: 'custom', message: 'day phase requires dayNumber >= 1' });
  }
  for (let index = 1; index < view.log.length; index += 1) {
    const previous = view.log[index - 1]!;
    const current = view.log[index]!;
    if (current.seq <= previous.seq) {
      ctx.addIssue({ code: 'custom', message: 'game log seq must be strictly increasing' });
      break;
    }
  }
}

function refinePublicSeats(players: readonly { readonly seat: number }[], ctx: z.RefinementCtx): void {
  if (new Set(players.map((player) => player.seat)).size !== players.length) {
    ctx.addIssue({ code: 'custom', message: 'duplicate seat in game view' });
  }
}

/** 全桌可见的对局投影：座位生死、已完成提名与按查看者裁剪过的日志。 */
export const publicGameViewSchema = z.strictObject({
  ...gameViewFields,
  kind: z.literal('public'),
  players: z.array(publicPlayerViewSchema).max(20),
}).superRefine((view, ctx) => {
  refineGameView(view, ctx);
  refinePublicSeats(view.players, ctx);
});

/** 玩家视角：公开部分加上本人座位与已送达的认知身份。 */
export const playerGameViewSchema = z.strictObject({
  ...gameViewFields,
  kind: z.literal('player'),
  players: z.array(publicPlayerViewSchema).max(20),
  self: playerSelfViewSchema,
}).superRefine((view, ctx) => {
  refineGameView(view, ctx);
  refinePublicSeats(view.players, ctx);
  if (!view.players.some((player) => player.seat === view.self.seat)) {
    ctx.addIssue({ code: 'custom', message: 'self seat is not a player seat' });
  }
});

/** 说书人（及全真相旁观者）视角；kind 表示数据形状，不代表房间权限。 */
export const storytellerGameViewSchema = z.strictObject({
  ...gameViewFields,
  kind: z.literal('storyteller'),
  players: z.array(storytellerPlayerViewSchema).max(20),
}).superRefine((view, ctx) => {
  refineGameView(view, ctx);
  refinePublicSeats(view.players, ctx);
});

export const gameViewSchema = z.discriminatedUnion('kind', [
  publicGameViewSchema,
  playerGameViewSchema,
  storytellerGameViewSchema,
]);

/** 命令与日志共用同一份声明文本规则，只有 `roleGuess` 的目标引用形状不同。 */
function publicClaimShape(target: z.ZodType) {
  return z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('statement'), text: visibleTextSchema(512) }),
    z.strictObject({
      type: z.literal('roleGuess'),
      guesses: z.array(z.strictObject({ target, role: roleIdSchema })).min(1).max(20),
    }),
    z.strictObject({
      type: z.literal('custom'),
      tag: z.string().min(1).max(64).regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
      text: visibleTextSchema(512).optional(),
    }),
  ]);
}

/** 写命令里的公开声明：目标只认座位号，操作者身份来自会话。 */
export const publicClaimCommandSchema = publicClaimShape(seatSchema);

/** 日志里的公开声明：core 原样落账 `PublicClaimEvent.claim`，`target` 是 `PlayerRef`。 */
export const publicClaimLogClaimSchema = publicClaimShape(logPlayerRefSchema);

/** `publicClaim` 日志条目的 `data`：声明者座位 + core 原样落账的声明。 */
export const publicClaimLogDataSchema = z.strictObject({
  seat: seatSchema,
  claim: publicClaimLogClaimSchema,
});

/** 对局写命令；操作者身份始终来自会话与座位绑定，载荷不接受 actor。 */
export const gameCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('enterDay') }),
  z.strictObject({ type: z.literal('endDay') }),
  z.strictObject({ type: z.literal('enterNight') }),
  z.strictObject({ type: z.literal('endNominations') }),
  z.strictObject({ type: z.literal('nominate'), nominee: seatSchema }),
  z.strictObject({ type: z.literal('publicClaim'), claim: publicClaimCommandSchema }),
  z.strictObject({ type: z.literal('storytellerKill'), target: seatSchema }),
  z.strictObject({
    type: z.literal('forceEnd'),
    winner: alignmentSchema,
    reason: visibleTextSchema(VERDICT_REASON_MAX),
  }),
]);

export const gameCommandRequestSchema = z.strictObject({
  roomId: roomCodeSchema,
  command: gameCommandSchema,
});

/** core 的稳定决策 id 含冒号与点，不能用房间标识符的字符集。 */
export const decisionIdSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9_.:-]+$/);
export const decisionKindSchema = z.enum(['storyteller', 'choose', 'vote']);

/**
 * 决策问题由宿主按查看者裁剪后下发；协议不解释问题内容，只要求是 JSON。
 * `kind` 与 `ownerSeat` 联动：`storyteller` 归属说书人，不带座位；`choose` /
 * `vote` 是玩家决策点，必须带归属座位 —— 通信层按 `ownerSeat` 路由，两者
 * 不一致会把决策发给错误的人或无处可发。
 */
export const pendingDecisionSchema = z.strictObject({
  id: decisionIdSchema,
  kind: decisionKindSchema,
  ownerSeat: seatSchema.optional(),
  question: z.json(),
}).superRefine((decision, ctx) => {
  if (decision.kind === 'storyteller') {
    if (decision.ownerSeat !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ownerSeat'],
        message: 'storyteller decision must not have an owner seat',
      });
    }
    return;
  }
  if (decision.ownerSeat === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['ownerSeat'],
      message: 'player decision requires an owner seat',
    });
  }
});

export const decisionAnswerRequestSchema = z.strictObject({
  roomId: roomCodeSchema,
  decisionId: decisionIdSchema,
  answer: z.json(),
});

export const decisionAbandonRequestSchema = z.strictObject({
  roomId: roomCodeSchema,
  decisionId: decisionIdSchema,
});

export type GamePhaseDto = z.infer<typeof gamePhaseSchema>;
export type GameStatusDto = z.infer<typeof gameStatusSchema>;
export type AlignmentDto = z.infer<typeof alignmentSchema>;
export type RoleIdDto = z.infer<typeof roleIdSchema>;
export type GameLogTypeDto = z.infer<typeof gameLogTypeSchema>;
export type GameLogEntryDto = z.infer<typeof gameLogEntrySchema>;
export type NominationRecordDto = z.infer<typeof nominationRecordSchema>;
export type GameVerdictDto = z.infer<typeof gameVerdictSchema>;
export type GameDayStateDto = z.infer<typeof gameDayStateSchema>;
export type PublicPlayerViewDto = z.infer<typeof publicPlayerViewSchema>;
export type PlayerSelfViewDto = z.infer<typeof playerSelfViewSchema>;
export type StorytellerPlayerViewDto = z.infer<typeof storytellerPlayerViewSchema>;
export type PublicGameViewDto = z.infer<typeof publicGameViewSchema>;
export type PlayerGameViewDto = z.infer<typeof playerGameViewSchema>;
export type StorytellerGameViewDto = z.infer<typeof storytellerGameViewSchema>;
export type GameViewDto = z.infer<typeof gameViewSchema>;
export type PublicClaimCommandDto = z.infer<typeof publicClaimCommandSchema>;
export type PublicClaimLogClaimDto = z.infer<typeof publicClaimLogClaimSchema>;
export type PublicClaimLogDataDto = z.infer<typeof publicClaimLogDataSchema>;
export type GameCommandDto = z.infer<typeof gameCommandSchema>;
export type GameCommandRequest = z.infer<typeof gameCommandRequestSchema>;
export type DecisionIdDto = z.infer<typeof decisionIdSchema>;
export type DecisionKindDto = z.infer<typeof decisionKindSchema>;
export type PendingDecisionDto = z.infer<typeof pendingDecisionSchema>;
export type DecisionAnswerRequest = z.infer<typeof decisionAnswerRequestSchema>;
export type DecisionAbandonRequest = z.infer<typeof decisionAbandonRequestSchema>;
