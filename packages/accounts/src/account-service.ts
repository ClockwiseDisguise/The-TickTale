import type { AccountId } from '@ticktale/core';
import type { Account, RecordsVisibility } from './account.js';
import type { AvatarFrameService } from './avatar-frames.js';
import { avatarImage, avatarVersion } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import type { BubbleThemeService } from './bubble-themes.js';
import type { CardBackService } from './card-backs.js';
import { AccountError } from './errors.js';
import type { InvitationCodeService } from './invitations/invitation-code-service.js';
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
  /** 填写邀请码时校验并消耗；未填写时由宿主决定是否允许注册。 */
  readonly invitationCode?: string;
}

export interface LoginInput {
  readonly username: string;
  readonly password: string;
  /** 同一浏览器标签页组共享的标识；提供时其他浏览器的旧会话会被顶替。 */
  readonly browserId?: string;
}

export interface AccountServiceDeps {
  readonly repository: AccountRepository;
  readonly passwords: PasswordHasher;
  readonly sessions: SessionService;
  readonly invitationCodes: InvitationCodeService;
  readonly frames: AvatarFrameService;
  readonly themes: BubbleThemeService;
  readonly cardBacks: CardBackService;
  readonly now: () => number;
  /** 账号 id 在 accounts 边界诞生；宿主可接 randomUUID，不走 core 的游戏 id 端口。 */
  readonly accountId: () => AccountId;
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
  return {
    async register(input) {
      const username = normalizeUsername(input.username);
      const email = normalizeEmail(input.email);
      const displayName = normalizeDisplayName(input.displayName);
      validatePassword(input.password);
      const passwordHash = await deps.passwords.hash(input.password);
      // 先完成请求校验与密码散列，再消耗邀请码，避免无效请求白白占掉次数。
      const invitation = input.invitationCode === undefined
        ? undefined
        : await deps.invitationCodes.consume(input.invitationCode);
      const account: Account = {
        id: deps.accountId(),
        username,
        email,
        displayName,
        avatar: null,
        avatarVersion: null,
        avatarFrameId: null,
        bubbleThemeId: null,
        cardBackId: null,
        recordsVisibility: 'public',
        tutorialSeen: false,
        passwordHash,
        status: 'active',
        role: 'user',
        createdAt: readTime(deps.now),
        lastActiveAt: null,
      };
      // 不先查重再写：两个注册同时到达时，唯一约束必须守在原子 insert 上。
      let inserted: Awaited<ReturnType<AccountRepository['insert']>>;
      try {
        inserted = await deps.repository.insert(account);
      } catch (error) {
        await releaseQuietly(deps.invitationCodes, invitation?.code);
        throw error;
      }
      if (inserted === 'username-taken' || inserted === 'email-taken') {
        await releaseQuietly(deps.invitationCodes, invitation?.code);
        throw new AccountError(
          inserted,
          inserted === 'username-taken' ? 'username is already taken' : 'email is already registered',
        );
      }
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
        return await deps.sessions.create(account.id, { browserId: input.browserId, expectedPasswordHash: account.passwordHash });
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
      if (avatarFrameId !== null) {
        const frame = await deps.frames.find(avatarFrameId);
        if (!frame) throw new AccountError('avatar-frame-not-found', 'avatar frame not found');
        if (frame.disabled) throw new AccountError('avatar-frame-disabled', 'avatar frame is disabled');
      }
      const account = await deps.repository.updateAvatarFrame(id, avatarFrameId);
      if (!account) {
        // 账号停用与素材被并发删除在存储层同形（都返回 undefined）；回查区分。
        if (avatarFrameId !== null && !(await deps.frames.find(avatarFrameId))) {
          throw new AccountError('avatar-frame-not-found', 'avatar frame not found');
        }
        throw new AccountError('account-unavailable', 'account is unavailable');
      }
      return accountProfile(account);
    },

    async updateBubbleTheme(id, bubbleThemeId) {
      if (bubbleThemeId !== null) {
        const theme = await deps.themes.find(bubbleThemeId);
        if (!theme) throw new AccountError('bubble-theme-not-found', 'bubble theme not found');
        if (theme.disabled) throw new AccountError('bubble-theme-disabled', 'bubble theme is disabled');
      }
      const account = await deps.repository.updateBubbleTheme(id, bubbleThemeId);
      if (!account) {
        // 账号停用与素材被并发删除在存储层同形（都返回 undefined）；回查区分。
        if (bubbleThemeId !== null && !(await deps.themes.find(bubbleThemeId))) {
          throw new AccountError('bubble-theme-not-found', 'bubble theme not found');
        }
        throw new AccountError('account-unavailable', 'account is unavailable');
      }
      return accountProfile(account);
    },

    async updateCardBack(id, cardBackId) {
      if (cardBackId !== null) {
        const cardBack = await deps.cardBacks.find(cardBackId);
        if (!cardBack) throw new AccountError('card-back-not-found', 'card back not found');
        if (cardBack.disabled) throw new AccountError('card-back-disabled', 'card back is disabled');
      }
      const account = await deps.repository.updateCardBack(id, cardBackId);
      if (!account) {
        // 账号停用与素材被并发删除在存储层同形（都返回 undefined）；回查区分。
        if (cardBackId !== null && !(await deps.cardBacks.find(cardBackId))) {
          throw new AccountError('card-back-not-found', 'card back not found');
        }
        throw new AccountError('account-unavailable', 'account is unavailable');
      }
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

/** 注册失败时尽量退回已占次数；回滚失败不能让原本的重名/存储错误变成新错误。 */
async function releaseQuietly(invitations: InvitationCodeService, code: string | undefined): Promise<void> {
  if (!code) return;
  try {
    await invitations.release(code);
  } catch {}
}

function publicProfileView(account: Account | undefined): PublicProfileView | undefined {
  return account?.status === 'active'
    ? { profile: publicAccountProfile(account), recordsVisibility: account.recordsVisibility }
    : undefined;
}
