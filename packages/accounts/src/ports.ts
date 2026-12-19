import type { AccountId, AiModelCapabilities, RoleId } from '@ticktale/core';
import type { Account, AccountRole, AccountStatus, RecordsVisibility } from './account.js';
import type { SessionRecord } from './session/session.js';

/** 用户名冲突优先于邮箱冲突；撞 id 不在此列，属于生成器/存储故障。 */
export type AccountInsertResult = 'inserted' | 'username-taken' | 'email-taken';

/** 管理员改邮箱：邮箱唯一约束由存储原子判定；账号存在但邮箱被占用不算失败写入。 */
export type AccountEmailUpdateResult =
  | { readonly status: 'updated'; readonly account: Account }
  | { readonly status: 'email-taken' }
  | { readonly status: 'not-found' };

export interface AccountListOptions {
  readonly query?: string;
  readonly status?: AccountStatus;
  readonly offset: number;
  readonly limit: number;
}

export interface AccountListPage {
  readonly accounts: readonly Account[];
  readonly total: number;
}

/**
 * 账号仓库由 persistence 实现。读方法返回快照，不泄漏可写存储引用；
 * 存储故障原样抛出，不用 undefined / false 伪装成查无记录或重复用户名。
 */
export interface AccountRepository {
  findById(id: AccountId): Promise<Account | undefined>;
  findByUsername(username: string): Promise<Account | undefined>;
  /** 批量读取；不存在的 id 静默缺席，保持输入无效与存储故障可区分。 */
  findMany(ids: readonly AccountId[]): Promise<readonly Account[]>;
  /**
   * 好友搜索：只返回 active 账号，排除查看者自己。用户名按前缀匹配，
   * 昵称按包含匹配；排序与截断由仓库负责，结果不超过 limit 条。
   */
  search(query: string, options: { readonly excludeId: AccountId; readonly limit: number }): Promise<readonly Account[]>;
  /**
   * 管理端列表：包含停用账号。query 大小写不敏感，匹配用户名前缀、邮箱前缀
   * 或昵称包含；排序固定 createdAt 降序、id 升序。total 是筛选后的总数。
   */
  list(options: AccountListOptions): Promise<AccountListPage>;
  /**
   * 按规范化 username 与 email 原子判重并写入：冲突返回对应结果，绝不覆盖旧记录。
   * 两者同时冲突时优先报 username-taken。id 也须唯一，撞 id 属于生成器/存储故障，
   * 应抛错；不能当重名吞掉。数据库实现必须用唯一约束，不能把先查再写当作并发保护。
   */
  insert(account: Account): Promise<AccountInsertResult>;
  /**
   * 原子地只更新 active 账号的昵称，返回更新后的快照；不存在/停用返回
   * undefined。不能整条覆盖，否则会抹掉并发的停用或密码变更。
   */
  updateDisplayName(id: AccountId, displayName: string): Promise<Account | undefined>;
  /**
   * 原子地只更新 active 账号的头像与内容版本；版本由用例层在写入时算一次，
   * 存储层原样保存，读取方不得再对 Data URL 重新摘要。
   */
  updateAvatar(id: AccountId, avatar: string, version: string): Promise<Account | undefined>;
  /**
   * 原子地只更新 active 账号选中的头像框素材 id；null 表示清除。
   * 存在性与启用状态由用例层在写入前裁定；素材在这之后被并发删除时返回
   * undefined（与账号不可用同形），由用例层回查区分。
   */
  updateAvatarFrame(id: AccountId, avatarFrameId: string | null): Promise<Account | undefined>;
  /**
   * 物理删除素材后的引用清理：把仍指向该 id 的账号字段置空。
   * 幂等；存储故障仍须抛出。数据库删除时的外键置空是并发兜底。
   */
  clearAvatarFrameReferences(frameId: string): Promise<void>;
  /**
   * 原子地只更新 active 账号选中的聊天气泡主题 id；null 表示回到原生气泡。
   * 存在性与启用状态由用例层裁定；素材在写入前被并发删除时返回 undefined。
   */
  updateBubbleTheme(id: AccountId, bubbleThemeId: string | null): Promise<Account | undefined>;
  /** 物理删除气泡主题后的引用清理：把仍指向该 id 的账号字段置空。幂等。 */
  clearBubbleThemeReferences(themeId: string): Promise<void>;
  /**
   * 原子地只更新 active 账号选中的牌背素材 id；null 表示使用内置牌背。
   * 存在性与启用状态由用例层裁定；素材在写入前被并发删除时返回 undefined。
   */
  updateCardBack(id: AccountId, cardBackId: string | null): Promise<Account | undefined>;
  /** 物理删除牌背后的引用清理：把仍指向该 id 的账号字段置空。幂等。 */
  clearCardBackReferences(cardBackId: string): Promise<void>;
  /**
   * 原子地只更新 active 账号的战绩可见范围；语义与 updateDisplayName 相同。
   */
  updateRecordsVisibility(id: AccountId, visibility: RecordsVisibility): Promise<Account | undefined>;
  /**
   * 原子地只更新 active 账号的新手教程完成状态；语义与 updateDisplayName 相同。
   */
  updateTutorialSeen(id: AccountId, tutorialSeen: boolean): Promise<Account | undefined>;
  /**
   * 管理端改邮箱：不要求账号 active，停用账号也可由管理员修正；邮箱唯一约束
   * 必须由存储原子判定，返回 email-taken 时不得改动旧记录。
   */
  updateEmail(id: AccountId, email: string): Promise<AccountEmailUpdateResult>;
  /**
   * 管理端重置密码：不要求账号 active；只写摘要，不覆盖其他字段。
   * 账号不存在返回 undefined。
   */
  updatePasswordHash(id: AccountId, passwordHash: string): Promise<Account | undefined>;
  /**
   * 幂等地把账号置为 disabled，返回更新后的快照；不存在返回 undefined。
   * 只改状态，不覆盖其他字段，避免抹掉并发的资料写入。
   */
  disable(id: AccountId): Promise<Account | undefined>;
  /** 幂等地把账号置回 active；不存在返回 undefined，只改状态。 */
  enable(id: AccountId): Promise<Account | undefined>;
  /** 幂等地只改角色；不存在返回 undefined，不覆盖其他字段。 */
  setRole(id: AccountId, role: AccountRole): Promise<Account | undefined>;
  /**
   * 只写最近活跃时间这一列，不读回账号；账号不存在时是空操作。
   * 写入频率由用例层节流，存储层不去重。
   */
  touchLastActive(id: AccountId, at: number): Promise<void>;
  /** 批量读取最近活跃时间；从未活跃或账号不存在时缺席，由调用方按 null 处理。 */
  findLastActive(ids: readonly AccountId[]): Promise<ReadonlyMap<AccountId, number>>;
}

/** 管理员维护的头像框素材；image 是规范化 Data URL，版本为内容摘要。 */
export interface AvatarFrameRecord {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly version: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface AvatarFrameRepository {
  list(includeDisabled: boolean): Promise<readonly AvatarFrameRecord[]>;
  find(id: string): Promise<AvatarFrameRecord | undefined>;
  insert(record: AvatarFrameRecord): Promise<void>;
  update(record: AvatarFrameRecord): Promise<void>;
  /** 物理删除；删除不存在的条目是空操作。账号引用由用例层在删除后清理。 */
  delete(id: string): Promise<void>;
}

/**
 * 管理员维护的聊天气泡主题；image 是规范化 Data URL，版本为内容摘要。
 * 宽高由服务端解析文件头得到，切片为 border-image-slice 四条切线。
 */
export interface BubbleThemeRecord {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly version: string;
  readonly width: number;
  readonly height: number;
  readonly sliceTop: number;
  readonly sliceRight: number;
  readonly sliceBottom: number;
  readonly sliceLeft: number;
  /** 渲染缩放，整数千分比（620 = 0.62）。 */
  readonly scaleBp: number;
  readonly textColor: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface BubbleThemeRepository {
  list(includeDisabled: boolean): Promise<readonly BubbleThemeRecord[]>;
  find(id: string): Promise<BubbleThemeRecord | undefined>;
  insert(record: BubbleThemeRecord): Promise<void>;
  update(record: BubbleThemeRecord): Promise<void>;
  /** 物理删除；删除不存在的条目是空操作。账号引用由用例层在删除后清理。 */
  delete(id: string): Promise<void>;
}

/** 管理员维护的牌背素材；宽高由服务端解析文件头得到，仅收 PNG / WebP。 */
export interface CardBackRecord {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly version: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface CardBackRepository {
  list(includeDisabled: boolean): Promise<readonly CardBackRecord[]>;
  find(id: string): Promise<CardBackRecord | undefined>;
  insert(record: CardBackRecord): Promise<void>;
  update(record: CardBackRecord): Promise<void>;
  /** 物理删除；删除不存在的条目是空操作。账号引用由用例层在删除后清理。 */
  delete(id: string): Promise<void>;
}

/** 账号级 AI 模型配置的存储载荷；payload 是密文，仓库不解析内容。 */
export interface AiSettingsRecord {
  readonly accountId: AccountId;
  readonly payload: string;
  readonly updatedAt: number;
}

export interface AiSettingsRepository {
  find(accountId: AccountId): Promise<AiSettingsRecord | undefined>;
  /** 整条覆盖；配置的唯一读取方是 accounts 服务，不需要部分更新语义。 */
  upsert(record: AiSettingsRecord): Promise<void>;
  /** 删除不存在的配置是空操作；存储故障仍须抛出。 */
  delete(accountId: AccountId): Promise<void>;
}

/**
 * 管理员维护的 API 地址预设；disabledAt 非空表示已禁用（可重新启用）。
 * 删除是物理删除，引用已删除预设的账号条目按缺失预设标记为不可用。
 */
export interface AiPresetRecord {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  /** 管理员填写的 API 文档链接；未填写时省略。 */
  readonly docsUrl?: string;
  readonly capabilities?: AiModelCapabilities;
  /** 地址修订号：baseUrl 变更或管理员主动清理凭据时递增。 */
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface AiPresetRepository {
  /** 默认只返回未禁用条目；includeDisabled 供管理员列表与账号配置解析使用。 */
  list(includeDisabled: boolean): Promise<readonly AiPresetRecord[]>;
  /** 管理员需要读取禁用条目以便启用或修改。 */
  find(id: string): Promise<AiPresetRecord | undefined>;
  insert(record: AiPresetRecord): Promise<void>;
  update(record: AiPresetRecord): Promise<void>;
  /** 物理删除；删除不存在的条目是空操作。 */
  delete(id: string): Promise<void>;
}

/** 自定义剧本本体；roles 保存后端 RoleId，creatorId 只用于展示与统计。 */
export interface CustomScriptRecord {
  readonly id: string;
  readonly creatorId: AccountId;
  readonly name: string;
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
  /** 写时复制生成的行记录来源，原创为 null；来源被删除后可能保留已不存在的 id，展示按「已删除」处理。 */
  readonly derivedFromId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** 账号对剧本的指针；同一账号对同一剧本只有一条。 */
export interface CustomScriptRef {
  readonly scriptId: string;
  readonly accountId: AccountId;
  readonly createdAt: number;
}

export interface ScriptPreferencesRecord {
  readonly favorites: readonly string[];
  readonly pinned: readonly string[];
}

export interface CustomScriptListOptions {
  readonly offset: number;
  readonly limit: number;
}

/** 列表与详情共用的投影：refCount 是引用总量（含创建者）。 */
export interface CustomScriptSummary {
  readonly script: CustomScriptRecord;
  readonly refCount: number;
}

export type CreateCustomScriptResult = 'created' | 'limit-reached';

export type ImportCustomScriptResult = 'imported' | 'already-held' | 'not-found' | 'limit-reached';

export type RemoveCustomScriptRefResult = 'removed' | 'absent' | 'not-found';

export interface UpdateCustomScriptInput {
  readonly scriptId: string;
  readonly accountId: AccountId;
  readonly name: string;
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
  readonly updatedAt: number;
  /** 写时复制的新行 id；引用量为 1 时就地修改不使用。 */
  readonly copyId: string;
}

export type UpdateCustomScriptResult =
  | { readonly status: 'updated'; readonly script: CustomScriptRecord; readonly refCount: number }
  | { readonly status: 'copied'; readonly script: CustomScriptRecord; readonly refCount: number }
  | { readonly status: 'forbidden' }
  | { readonly status: 'not-found' };

/**
 * 剧本本体与账号引用的共享存储。所有引用等价：能否编辑只看是否持有引用。
 * 创建、导入在同一事务内按账号串行计数；编辑、删除对剧本行加锁，
 * 保证归零删除与写时复制不会互相踩踏。
 */
export interface CustomScriptRepository {
  /** 未设置时返回 undefined，显式清空后保留空数组。 */
  getPreferences(accountId: AccountId): Promise<ScriptPreferencesRecord | undefined>;
  /** 原子检查所有非内置收藏的持有权并整体替换。移除与写时复制在各自的事务内同步维护偏好。 */
  savePreferences(
    accountId: AccountId, preferences: ScriptPreferencesRecord, builtInIds: ReadonlySet<string>, previous?: ScriptPreferencesRecord,
  ): Promise<'saved' | 'forbidden' | 'conflict'>;
  /** 当前账号持有引用的剧本，按更新时间倒序；refCount 为引用总量。 */
  listMine(accountId: AccountId, options: CustomScriptListOptions): Promise<readonly CustomScriptSummary[]>;
  /** 任意登录账号可按 id 读取，不要求持有引用。 */
  find(scriptId: string): Promise<CustomScriptSummary | undefined>;
  /** 写入剧本与创建者引用；账号引用数达到 limit 时不写入。 */
  create(script: CustomScriptRecord, limit: number): Promise<CreateCustomScriptResult>;
  /** 幂等导入；已持有时返回 already-held，不增加引用。 */
  importRef(scriptId: string, accountId: AccountId, createdAt: number, limit: number): Promise<ImportCustomScriptResult>;
  /** 只移除自己的引用；引用归零时在同一事务内物理删除剧本。 */
  removeRef(scriptId: string, accountId: AccountId): Promise<RemoveCustomScriptRefResult>;
  /** 引用量为 1 就地修改；大于 1 时按 copyId 写时复制并转移编辑者的引用。 */
  update(input: UpdateCustomScriptInput): Promise<UpdateCustomScriptResult>;
  hasRef(scriptId: string, accountId: AccountId): Promise<boolean>;
}

/**
 * 可逆加密端口：只用于账号托管的第三方凭据，不能拿来做密码摘要。
 * AAD 绑定账号 id，密文被复制到其他账号时必须解密失败。
 */
export interface CredentialCipher {
  encrypt(accountId: AccountId, plaintext: string): string;
  decrypt(accountId: AccountId, ciphertext: string): string;
}

export interface SessionStore {
  find(tokenHash: string): Promise<SessionRecord | undefined>;
  /** 摘要须唯一；重复返回 false，旧会话原样保留。 */
  insert(session: SessionRecord): Promise<boolean>;
  /** 删除不存在的会话是空操作；存储故障仍须抛出。 */
  delete(tokenHash: string): Promise<void>;
  /**
   * 删除该账号的全部会话；没有会话是空操作，存储故障仍须抛出。
   * 用于重置密码后让旧凭据签发的会话立即失效。
   */
  deleteByAccount(accountId: AccountId): Promise<void>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /**
   * encoded 缺省表示查无账号：仍做一次密码散列工作，再返回 false，避免
   * 为未知用户名走零成本捷径。这是成本对齐，不承诺网络响应严格等时。
   */
  verify(password: string, encoded: string | undefined): Promise<boolean>;
}

export interface SessionTokens {
  /** 32 字节密码学随机数的无填充 base64url 编码；每次创建全新令牌。 */
  create(): string;
  /** 单向摘要；存储键只能用它，原文不能进入仓库。 */
  digest(token: string): string;
}

export type AiTrialPreferenceMode = 'auto' | 'trial' | 'personal';

export interface AiTrialConfigRecord {
  readonly enabled: boolean;
  readonly presetId: string | null;
  readonly presetRevision: number;
  readonly model: string;
  readonly encryptedKey: string | null;
  readonly thinking: 'auto' | 'enabled' | 'disabled';
  readonly reasoningEffort: 'auto' | 'low' | 'high' | 'max';
  readonly maxTokens: number | null;
  readonly defaultAccountQuota: number;
  readonly dailySiteLimit: number;
  readonly maxAiSeats: number;
  readonly updatedAt: number;
}

export interface AccountAiTrialRecord {
  readonly accountId: AccountId;
  readonly mode: AiTrialPreferenceMode;
  readonly usedRequests: number;
  readonly bonusRequests: number;
  readonly disabled: boolean;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly updatedAt: number;
}

export interface AiTrialDailyUsageRecord {
  readonly periodKey: string;
  readonly usedRequests: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly updatedAt: number;
}

export interface AiTrialTotalsRecord {
  readonly usedRequests: number;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
}

export interface AiTrialRepository {
  getConfig(): Promise<AiTrialConfigRecord | undefined>;
  saveConfig(record: AiTrialConfigRecord): Promise<AiTrialConfigRecord>;
  getAccountUsage(accountId: AccountId): Promise<AccountAiTrialRecord | undefined>;
  listAccountUsages(limit?: number): Promise<readonly AccountAiTrialRecord[]>;
  setAccountMode(accountId: AccountId, mode: AiTrialPreferenceMode, at: number): Promise<AccountAiTrialRecord>;
  adjustAccount(
    accountId: AccountId,
    patch: { readonly bonusRequests?: number; readonly disabled?: boolean; readonly resetUsed?: boolean },
    at: number,
  ): Promise<AccountAiTrialRecord>;
  getDailyUsage(periodKey: string): Promise<AiTrialDailyUsageRecord | undefined>;
  getTotals(): Promise<AiTrialTotalsRecord>;
  /** 原子扣减 1 次调用次数（同步计入账号与今日全站）。 */
  recordRequest(accountId: AccountId, periodKey: string, at: number): Promise<void>;
  /** 累加单次请求的实际 Token 消耗。 */
  recordTokens(
    accountId: AccountId,
    periodKey: string,
    tokens: { readonly inputTokens: number; readonly cachedTokens: number; readonly outputTokens: number },
    at: number,
  ): Promise<void>;
}
