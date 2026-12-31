import { DEFAULT_LOADING_ANIMATION, type AccountId, type LoadingAnimation } from '@ticktale/core';
import type { Account, RecordsVisibility } from './account.js';
import type { AvatarFrameService } from './avatar-frames.js';
import { avatarImage, avatarVersion } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import type { BubbleThemeService } from './bubble-themes.js';
import type { CardBackService } from './card-backs.js';
import type { AdmissionField, AdmissionGrant, AdmissionRequest } from './admission/ports.js';
import type { AdmissionSettings } from './admission/settings.js';
import { AccountError } from './errors.js';
import type { AccountRepository, PasswordHasher } from './ports.js';
import { normalizeAvatar } from './policies/avatar.js';
import { normalizeDisplayName } from './policies/display-name.js';
import { normalizeEmail } from './policies/email.js';
import { isLoginPassword, normalizeUsername, validatePassword } from './policies/registration.js';
import { accountProfile, publicAccountProfile } from './profile.js';
import type { AccountProfile, PublicProfileView } from './profile.js';
import type { SessionService } from './session/session-service.js';
import type { SessionGrant } from './session/session.js';
import { readTime } from './time.js';

export interface RegistrationInput {
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  readonly password: string;
  /** 一次注册只走一个准入插件；凭据语义由插件裁定。 */
  readonly admission: AdmissionRequest;
}

export interface LoginInput {
  readonly username: string;
  readonly password: string;
  /** 同一浏览器标签页组共享的标识；提供时其他浏览器的旧会话会被顶替。 */
  readonly browserId?: string;
}

/** 宿主日志端口；accounts 不直接写进程日志，confirm 失败这类必须留痕的事件交给宿主。 */
export interface AccountServiceLogger {
  error(message: string, error?: unknown): void;
}

export interface AccountServiceDeps {
  readonly repository: AccountRepository;
  readonly passwords: PasswordHasher;
  readonly sessions: SessionService;
  readonly admissions: AdmissionSettings;
  readonly frames: AvatarFrameService;
  readonly themes: BubbleThemeService;
  readonly cardBacks: CardBackService;
  readonly now: () => number;
  /** 账号 id 在 accounts 边界诞生；宿主可接 randomUUID，不走 core 的游戏 id 端口。 */
  readonly accountId: () => AccountId;
  readonly logger?: AccountServiceLogger;
}

export interface AccountService {
  /** 注册不自动登录；成功仅返回资料，重名按 username-taken 报错。 */
  register(input: RegistrationInput): Promise<AccountProfile>;
  /** 用户名不存在、密码错误和停用统一为 invalid-credentials。 */
  login(input: LoginInput): Promise<SessionGrant>;
  /** 按 id 的方法只供可信服务端使用；HTTP 宿主须先确认访问者权限。 */
  getProfile(id: AccountId): Promise<AccountProfile | undefined>;
  /**
   * 他人主页：账号停用或不存在时返回 undefined。可见范围只约束汇总统计，
   * 昵称、头像等基本信息仍对他人可见。
   */
  getPublicProfile(id: AccountId): Promise<PublicProfileView | undefined>;
  /** 按用户名读取同一种主页视图；用户名格式不合法时抛 invalid-username。 */
  getPublicProfileByUsername(username: string): Promise<PublicProfileView | undefined>;
  /** 当前头像的二进制内容；仅供 HTTP 宿主输出独立缓存资源。停用账号仍可读取。 */
  getAvatarImage(id: AccountId): Promise<AvatarImage | undefined>;
  updateDisplayName(id: AccountId, displayName: string): Promise<AccountProfile>;
  /** 头像以规范化 Data URL 保存；校验失败抛 invalid-avatar。 */
  updateAvatar(id: AccountId, avatar: string): Promise<AccountProfile>;
  /**
   * 只接受启用中的素材 id，null 表示清除。素材删除后引用已由删除流程清空；
   * 这里仍按不存在处理，避免留下悬空引用。
   */
  updateAvatarFrame(id: AccountId, avatarFrameId: string | null): Promise<AccountProfile>;
  /**
   * 只接受启用中的主题 id，null 表示回到原生气泡。素材删除后引用已由删除流程清空；
   * 这里仍按不存在处理，避免留下悬空引用。
   */
  updateBubbleTheme(id: AccountId, bubbleThemeId: string | null): Promise<AccountProfile>;
  /**
   * 只接受启用中的牌背 id，null 表示使用内置牌背。素材删除后引用已由删除流程清空；
   * 这里仍按不存在处理，避免留下悬空引用。
   */
  updateCardBack(id: AccountId, cardBackId: string | null): Promise<AccountProfile>;
  updateLoadingAnimation(id: AccountId, loadingAnimation: LoadingAnimation): Promise<AccountProfile>;
  /** 可见范围只影响他人查看主页，不影响房间内的昵称与头像投影。 */
  updateRecordsVisibility(id: AccountId, visibility: RecordsVisibility): Promise<AccountProfile>;
  /** 标记新手教程已完成；重复调用保持幂等。 */
  markTutorialSeen(id: AccountId): Promise<AccountProfile>;
  /** 最近一次成功解析会话的时间；从未活跃为 null。只用于好友等社交投影。 */
  getLastActive(id: AccountId): Promise<number | null>;
}

/**
 * 账号用例层：校验与凭据验证在这里，数据库的原子性在仓库端口上约定。
 * 不依赖房间/对局，不接收 HTTP 对象；宿主负责入站限流、身份与授权边界。
 */
export function createAccountService(deps: AccountServiceDeps): AccountService {
  const frameSelection: AssetSelectionAdapter = {
    find: (assetId) => deps.frames.find(assetId),
    notFound: () => new AccountError('avatar-frame-not-found', 'avatar frame not found'),
    disabled: () => new AccountError('avatar-frame-disabled', 'avatar frame is disabled'),
  };
  const themeSelection: AssetSelectionAdapter = {
    find: (assetId) => deps.themes.find(assetId),
    notFound: () => new AccountError('bubble-theme-not-found', 'bubble theme not found'),
    disabled: () => new AccountError('bubble-theme-disabled', 'bubble theme is disabled'),
  };
  const cardBackSelection: AssetSelectionAdapter = {
    find: (assetId) => deps.cardBacks.find(assetId),
    notFound: () => new AccountError('card-back-not-found', 'card back not found'),
    disabled: () => new AccountError('card-back-disabled', 'card back is disabled'),
  };

  return {
    async register(input) {
      const username = normalizeUsername(input.username);
      const email = normalizeEmail(input.email);
      const displayName = normalizeDisplayName(input.displayName);
      validatePassword(input.password);
      const passwordHash = await deps.passwords.hash(input.password);
      // 先完成请求校验与密码散列，再触碰准入资源，避免无效请求消耗邀请码或占用学号。
      // 形状校验必须早于插件解析：CLI 与未来宿主没有 zod 兜底，缺失或非对象会在此处变成 TypeError。
      const admission: unknown = input.admission;
      if (!isRecord(admission) || !isRecord(admission.credentials)) throw invalidAdmissionCredentials();
      // 白名单外与后台已禁用都视同不存在；两种情况都不能发出站请求或占用 subject。
      const plugin = await deps.admissions.resolve(input.admission.pluginId);
      if (!plugin) throw new AccountError('admission-plugin-not-found', 'admission plugin is not available');
      validateAdmissionCredentials(plugin.descriptor.fields, input.admission.credentials);
      const outcome = await plugin.admit(input.admission, { now: deps.now });
      if (outcome.status === 'rejected') {
        throw new AccountError(outcome.code, 'admission was rejected');
      }
      const grant = outcome.grant;
      // accountId 与账号构造（含时钟读取）都必须在释放守卫内：任一步抛错都要退回占位。
      let accountId: AccountId;
      let account: Account;
      try {
        accountId = deps.accountId();
        await grant.bind(accountId);
        account = {
          id: accountId,
          username,
          email,
          displayName,
          avatar: null,
          avatarVersion: null,
          avatarFrameId: null,
          bubbleThemeId: null,
          cardBackId: null,
          loadingAnimation: DEFAULT_LOADING_ANIMATION,
          recordsVisibility: 'public',
          tutorialSeen: false,
          passwordHash,
          sessionEpoch: 0, browserEpoch: 0, browserId: null,
          status: 'active',
          role: 'user',
          createdAt: readTime(deps.now),
          lastActiveAt: null,
        };
      } catch (error) {
        await releaseGrantQuietly(grant);
        throw error;
      }
      // 不先查重再写：两个注册同时到达时，唯一约束必须守在原子 insert 上。
      let inserted: Awaited<ReturnType<AccountRepository['insert']>>;
      try {
        inserted = grant.subjectId === undefined
          ? await deps.repository.insert(account)
          : await deps.repository.insertBound(account, grant.subjectId, deps.now);
      } catch (error) {
        await releaseGrantQuietly(grant);
        throw error;
      }
      if (inserted === 'username-taken' || inserted === 'email-taken') {
        await releaseGrantQuietly(grant);
        throw new AccountError(
          inserted,
          inserted === 'username-taken' ? 'username is already taken' : 'email is already registered',
        );
      }
      if (grant.subjectId === undefined) await confirmGrantQuietly(grant, deps.logger);
      return accountProfile(account);
    },

    async login(input) {
      let username: string;
      try {
        username = normalizeUsername(input.username);
      } catch (error) {
        if (error instanceof AccountError && error.code === 'invalid-username') throw invalidCredentials();
        throw error;
      }
      if (!isLoginPassword(input.password)) throw invalidCredentials();
      const account = await deps.repository.findByUsername(username);
      // 查无账号也交给密码端口做同级工作；停用判断在验证之后，避免状态捷径。
      const valid = await deps.passwords.verify(input.password, account?.passwordHash);
      if (!valid || !account || account.status !== 'active') throw invalidCredentials();
      try {
        return await deps.sessions.create(account.id, {
          browserId: input.browserId, expectedPasswordHash: account.passwordHash, expectedSessionEpoch: account.sessionEpoch,
        });
      } catch (error) {
        // 验证期间密码变更或账号被停用/删除，仍按凭据失败响应；存储故障不能被掩盖。
        if (error instanceof AccountError && error.code === 'account-unavailable') throw invalidCredentials();
        throw error;
      }
    },

    async getProfile(id) {
      const account = await deps.repository.findById(id);
      return account?.status === 'active' ? accountProfile(account) : undefined;
    },

    async getPublicProfile(id) {
      return publicProfileView(await deps.repository.findById(id));
    },

    async getPublicProfileByUsername(username) {
      return publicProfileView(await deps.repository.findByUsername(normalizeUsername(username)));
    },

    async getAvatarImage(id) {
      // 头像属于展示用基本资料，停用账号的图片仍可输出，便于历史房间与好友列表不出现破图。
      const account = await deps.repository.findById(id);
      return account?.avatar && account.avatarVersion
        ? avatarImage(account.avatar, account.avatarVersion)
        : undefined;
    },

    async updateDisplayName(id, displayName) {
      const normalized = normalizeDisplayName(displayName);
      const account = await deps.repository.updateDisplayName(id, normalized);
      if (!account) throw new AccountError('account-unavailable', 'account is unavailable');
      return accountProfile(account);
    },

    async updateAvatar(id, avatar) {
      const normalized = normalizeAvatar(avatar);
      // 版本只在写入时摘要一次；此后投影与图片读取都直接复用。
      const account = await deps.repository.updateAvatar(id, normalized, avatarVersion(normalized));
      if (!account) throw new AccountError('account-unavailable', 'account is unavailable');
      return accountProfile(account);
    },

    async updateAvatarFrame(id, avatarFrameId) {
      return updateAssetSelection(
        id, avatarFrameId, frameSelection,
        (accountId, selection) => deps.repository.updateAvatarFrame(accountId, selection),
      );
    },

    async updateBubbleTheme(id, bubbleThemeId) {
      return updateAssetSelection(
        id, bubbleThemeId, themeSelection,
        (accountId, selection) => deps.repository.updateBubbleTheme(accountId, selection),
      );
    },

    async updateCardBack(id, cardBackId) {
      return updateAssetSelection(
        id, cardBackId, cardBackSelection,
        (accountId, selection) => deps.repository.updateCardBack(accountId, selection),
      );
    },

    async updateLoadingAnimation(id, loadingAnimation) {
      const account = await deps.repository.updateLoadingAnimation(id, loadingAnimation);
      if (!account) throw new AccountError('account-unavailable', 'account is unavailable');
      return accountProfile(account);
    },

    async updateRecordsVisibility(id, visibility) {
      const account = await deps.repository.updateRecordsVisibility(id, visibility);
      if (!account) throw new AccountError('account-unavailable', 'account is unavailable');
      return accountProfile(account);
    },

    async markTutorialSeen(id) {
      const account = await deps.repository.updateTutorialSeen(id, true);
      if (!account) throw new AccountError('account-unavailable', 'account is unavailable');
      return accountProfile(account);
    },

    async getLastActive(id) {
      return (await deps.repository.findLastActive([id])).get(id) ?? null;
    },
  };
}

function invalidCredentials(): AccountError {
  return new AccountError('invalid-credentials', 'invalid credentials');
}

interface AssetSelectionAdapter {
  find(id: string): Promise<{ readonly disabled: boolean } | undefined>;
  notFound(): AccountError;
  disabled(): AccountError;
}

/** 三种装扮选材共用：校验所选素材存在且启用、原子写入、并发删除时回查区分。 */
async function updateAssetSelection(
  id: AccountId,
  assetId: string | null,
  selection: AssetSelectionAdapter,
  write: (id: AccountId, assetId: string | null) => Promise<Account | undefined>,
): Promise<AccountProfile> {
  if (assetId !== null) {
    const asset = await selection.find(assetId);
    if (!asset) throw selection.notFound();
    if (asset.disabled) throw selection.disabled();
  }
  const account = await write(id, assetId);
  if (!account) {
    // 账号停用与素材被并发删除在存储层同形（都返回 undefined）；回查区分。
    if (assetId !== null && !(await selection.find(assetId))) {
      throw selection.notFound();
    }
    throw new AccountError('account-unavailable', 'account is unavailable');
  }
  return accountProfile(account);
}

/** 注册失败时尽量退回已占资源；回滚失败不能让原本的重名/存储错误变成新错误。 */
async function releaseGrantQuietly(grant: AdmissionGrant): Promise<void> {
  try {
    await grant.release();
  } catch {}
}

/** 通用插件确认失败时保留已创建账号，同时避免记录插件原始异常。 */
async function confirmGrantQuietly(grant: AdmissionGrant, logger: AccountServiceLogger | undefined): Promise<void> {
  try {
    await grant.confirm();
  } catch {
    (logger ?? console).error('admission grant confirmation failed', { category: 'admission-confirmation' });
  }
}

/** 凭据字段集合由 descriptor 裁定；插件的语义校验发生在 admit。 */
function validateAdmissionCredentials(fields: readonly AdmissionField[], credentials: unknown): void {
  if (!isRecord(credentials)) throw invalidAdmissionCredentials();
  const declared = new Map(fields.map((field) => [field.name, field]));
  for (const name of Object.keys(credentials)) {
    if (!declared.has(name)) throw invalidAdmissionCredentials();
  }
  for (const field of fields) {
    if (!Object.hasOwn(credentials, field.name)) {
      if (field.required) throw invalidAdmissionCredentials();
      continue;
    }
    const value = credentials[field.name];
    // 非字符串（例如 undefined）不能落到 .length 上变成 TypeError；可选字段仍允许空串。
    if (typeof value !== 'string') throw invalidAdmissionCredentials();
    if (value.length > field.maxLength) throw invalidAdmissionCredentials();
    // 必填项 trim 后为空等同缺失；空白串穿透到 admit 只会让插件各自兜底。
    if (field.required && value.trim().length === 0) throw invalidAdmissionCredentials();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidAdmissionCredentials(): AccountError {
  return new AccountError('invalid-request', 'invalid admission credentials');
}

function publicProfileView(account: Account | undefined): PublicProfileView | undefined {
  return account?.status === 'active'
    ? { profile: publicAccountProfile(account), recordsVisibility: account.recordsVisibility }
    : undefined;
}
