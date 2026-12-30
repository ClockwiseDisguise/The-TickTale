import { randomUUID } from 'node:crypto';
import {
  createAccountAdministrationService, createAccountService, createAiPresetService, createAiSettingsService,
  createAiTrialService, createAvatarFrameService, createBubbleThemeService, createCardBackService, createCustomScriptService,
  createFriendsService, createGameStatsService,
  createAdmissionRegistry, createAdmissionSettings,
  createInvitationCodeService, createPasswordHasher, createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type {
  AccountAdministrationService, AccountRepository, AccountService, AccountServiceLogger, AdmissionPlugin,
  AdmissionPluginStateRepository, AdmissionSettings,
  AiPresetRepository, AiPresetService,
  AiSettingsRepository, AiSettingsService, AiTrialRepository, AiTrialService, AvatarFrameRepository, AvatarFrameService, BubbleThemeRepository,
  BubbleThemeService, CardBackRepository, CardBackService, CredentialCipher, CustomScriptRepository,
  CustomScriptService, FriendRepository, FriendsService,
  GameStatsRepository, GameStatsService, GameArchiveRepository, LlmRequestRepository,
  InvitationCodeRepository, InvitationCodeService, SessionService, SessionStore,
} from '@ticktale/accounts';
import { createMemoryFeedback, type FeedbackStore, createMemoryNotices, type NoticeStore, createCaptchaSettings, createInMemoryAiTrialRepository, type CaptchaSettings } from '@ticktale/persistence';
import type { AccountId } from '@ticktale/core';

export interface AccountServices {
  readonly accounts: AccountService;
  verifyAccountPassword(id: AccountId, password: string): Promise<boolean>;
  readonly sessions: SessionService;
  readonly friends: FriendsService;
  readonly gameStats: GameStatsService;
  readonly gameArchive: GameArchiveRepository;
  readonly llmRequests: LlmRequestRepository;
  readonly administration: AccountAdministrationService;
  readonly invitationCodes: InvitationCodeService;
  readonly admissions: AdmissionSettings;
  readonly feedback: FeedbackStore;
  readonly notices: NoticeStore;
  readonly captchaSettings: CaptchaSettings;
  readonly aiPresets: AiPresetService;
  readonly aiSettings: AiSettingsService;
  readonly aiTrial: AiTrialService;
  readonly avatarFrames: AvatarFrameService;
  readonly bubbleThemes: BubbleThemeService;
  readonly cardBacks: CardBackService;
  readonly customScripts: CustomScriptService;
  readonly scriptPool: CustomScriptRepository['pool'];
}

export interface AccountServiceOptions {
  readonly sessionTtlMs: number;
  readonly feedback?: FeedbackStore;
  readonly notices?: NoticeStore;
  readonly captchaSettings?: CaptchaSettings;
  /** 组合根已装配并按白名单筛选的准入插件；注册表直接由它构造，这里不再校验 id。 */
  readonly admissionPlugins?: readonly AdmissionPlugin[];
  /** 启停状态必须由宿主显式给出：缺省成内存实现会让忘记接线的组合根悄悄退回「全部启用」。 */
  readonly admissionPluginStateRepository: AdmissionPluginStateRepository;
  /** 组合根已构造的邀请码服务（装配邀请码插件时需要）；缺省时按仓库在内部构造。 */
  readonly invitationCodes?: InvitationCodeService;
  /** 宿主日志端口：账号写入成功后 grant.confirm() 失败必须留痕告警。 */
  readonly logger?: AccountServiceLogger;
  readonly aiSettingsRepository: AiSettingsRepository;
  readonly aiPresetRepository: AiPresetRepository;
  readonly aiTrialRepository?: AiTrialRepository;
  readonly avatarFrameRepository: AvatarFrameRepository;
  readonly bubbleThemeRepository: BubbleThemeRepository;
  readonly cardBackRepository: CardBackRepository;
  readonly customScriptRepository: CustomScriptRepository;
  /** 缺少主密钥时配置服务仍存在，但读写会以 ai-settings-unavailable 拒绝。 */
  readonly aiSettingsCipher?: CredentialCipher;
  readonly now?: () => number;
  readonly accountId?: () => AccountId;
  readonly friendRequestId?: () => string;
  readonly invitationId?: () => string;
  readonly invitationCode?: () => string;
  readonly aiPresetId?: () => string;
  readonly avatarFrameId?: () => string;
  readonly bubbleThemeId?: () => string;
  readonly cardBackId?: () => string;
  readonly scriptId?: () => string;
}

/** 账号、会话与好友服务共用同一账号仓库；令牌、摘要与申请 id 策略固定在包内。 */
export function createAccountServices(
  repository: AccountRepository,
  friendRepository: FriendRepository,
  records: { stats: GameStatsRepository; gameArchive: GameArchiveRepository; llmRequests: LlmRequestRepository },
  invitationCodeRepository: InvitationCodeRepository,
  store: SessionStore,
  options: AccountServiceOptions,
): AccountServices {
  const now = options.now ?? Date.now;
  const passwords = createPasswordHasher();
  const sessions = createSessionService({
    accounts: repository,
    store,
    tokens: createSessionTokens(),
    now,
    lifetimeMs: options.sessionTtlMs,
  });
  const invitationCodes = options.invitationCodes ?? createInvitationCodeService({
    repository: invitationCodeRepository,
    now,
    ...(options.invitationId ? { invitationId: options.invitationId } : {}),
    ...(options.invitationCode ? { generateCode: options.invitationCode } : {}),
  });
  const admissions = createAdmissionSettings({
    registry: createAdmissionRegistry(options.admissionPlugins ?? []),
    states: options.admissionPluginStateRepository,
    now,
  });
  const avatarFrames = createAvatarFrameService({
    repository: options.avatarFrameRepository,
    accounts: repository,
    now,
    ...(options.avatarFrameId ? { frameId: options.avatarFrameId } : {}),
  });
  const bubbleThemes = createBubbleThemeService({
    repository: options.bubbleThemeRepository,
    accounts: repository,
    now,
    ...(options.bubbleThemeId ? { themeId: options.bubbleThemeId } : {}),
  });
  const cardBacks = createCardBackService({
    repository: options.cardBackRepository,
    accounts: repository,
    now,
    ...(options.cardBackId ? { cardBackId: options.cardBackId } : {}),
  });
  const accounts = createAccountService({
    repository,
    sessions,
    passwords,
    admissions,
    frames: avatarFrames,
    themes: bubbleThemes,
    cardBacks,
    now,
    accountId: options.accountId ?? (() => randomUUID() as AccountId),
    ...(options.logger ? { logger: options.logger } : {}),
  });
  const friends = createFriendsService({
    accounts: repository,
    friends: friendRepository,
    now,
    requestId: options.friendRequestId ?? (() => randomUUID()),
  });
  const gameStats = createGameStatsService(records.stats);
  const customScripts = createCustomScriptService({
    repository: options.customScriptRepository,
    accounts: repository,
    now,
    ...(options.scriptId ? { scriptId: options.scriptId } : {}),
  });
  const administration = createAccountAdministrationService({
    accounts: repository, friends: friendRepository, passwords, sessions,
  });
  const aiPresets = createAiPresetService({
    repository: options.aiPresetRepository,
    now,
    ...(options.aiPresetId ? { presetId: options.aiPresetId } : {}),
  });
  const aiSettings = createAiSettingsService({
    repository: options.aiSettingsRepository,
    presets: options.aiPresetRepository,
    ...(options.aiSettingsCipher ? { cipher: options.aiSettingsCipher } : {}),
    now,
  });
  const aiTrial = createAiTrialService({
    repository: options.aiTrialRepository ?? createInMemoryAiTrialRepository(repository, options.aiPresetRepository),
    presets: options.aiPresetRepository,
    accounts: repository,
    ...(options.aiSettingsCipher ? { cipher: options.aiSettingsCipher } : {}),
    now,
  });
  return {
    gameArchive: records.gameArchive, llmRequests: records.llmRequests,
    feedback: options.feedback ?? createMemoryFeedback(),
    notices: options.notices ?? createMemoryNotices(),
    captchaSettings: options.captchaSettings ?? createCaptchaSettings(),
    async verifyAccountPassword(id, password) {
      const account = await repository.findById(id);
      const valid = await passwords.verify(password, account?.passwordHash);
      return valid && account?.status === 'active';
    },
    accounts, sessions, friends, gameStats, administration, invitationCodes, admissions, aiPresets, aiSettings, aiTrial, avatarFrames, bubbleThemes, cardBacks, customScripts,
    scriptPool: options.customScriptRepository.pool,
  };
}
