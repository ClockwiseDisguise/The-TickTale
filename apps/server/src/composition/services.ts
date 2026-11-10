import { randomUUID } from 'node:crypto';
import {
  createAccountAdministrationService, createAccountService, createFriendsService, createGameStatsService,
  createInvitationCodeService, createPasswordHasher, createRegistrationInvitationService, createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type {
  AccountAdministrationService, AccountRepository, AccountService, FriendRepository, FriendsService,
  GameStatsRepository, GameStatsService, InvitationCodeRepository, InvitationCodeService,
  RegistrationInvitationRepository, RegistrationInvitationService,
  SessionService, SessionStore,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { createInMemoryRegistrationInvitationRepository } from '@ticktale/persistence';

export interface AccountServices {
  readonly accounts: AccountService;
  readonly sessions: SessionService;
  readonly friends: FriendsService;
  readonly gameStats: GameStatsService;
  readonly administration: AccountAdministrationService;
  readonly registrationInvitations: RegistrationInvitationService;
  readonly invitationCodes: InvitationCodeService;
}

export interface AccountServiceOptions {
  readonly sessionTtlMs: number;
  readonly now?: () => number;
  readonly accountId?: () => AccountId;
  readonly friendRequestId?: () => string;
  readonly registrationInvitations?: RegistrationInvitationRepository;
  readonly invitationId?: () => string;
  readonly invitationCode?: () => string;
}

/** 账号、会话与好友服务共用同一账号仓库；令牌、摘要与申请 id 策略固定在包内。 */
export function createAccountServices(
  repository: AccountRepository,
  friendRepository: FriendRepository,
  gameStatsRepository: GameStatsRepository,
  invitationCodeRepository: InvitationCodeRepository,
  store: SessionStore,
  options: AccountServiceOptions,
): AccountServices {
  const now = options.now ?? Date.now;
  const passwords = createPasswordHasher();
  const invitationRepository = options.registrationInvitations ?? createInMemoryRegistrationInvitationRepository(repository, invitationCodeRepository);
  const sessions = createSessionService({
    accounts: repository,
    store,
    tokens: createSessionTokens(),
    now,
    lifetimeMs: options.sessionTtlMs,
  });
  const invitationCodes = createInvitationCodeService({
    repository: invitationCodeRepository,
    now,
    ...(options.invitationId ? { invitationId: options.invitationId } : {}),
    ...(options.invitationCode ? { generateCode: options.invitationCode } : {}),
  });
  const accounts = createAccountService({
    repository,
    sessions,
    passwords,
    invitationCodes,
    now,
    accountId: options.accountId ?? (() => randomUUID() as AccountId),
    registrationInvitations: invitationRepository,
  });
  const friends = createFriendsService({
    accounts: repository,
    friends: friendRepository,
    now,
    requestId: options.friendRequestId ?? (() => randomUUID()),
  });
  const gameStats = createGameStatsService(gameStatsRepository);
  const administration = createAccountAdministrationService({
    accounts: repository, friends: friendRepository, passwords, sessions,
  });
  const registrationInvitations = createRegistrationInvitationService({ accounts: repository, repository: invitationRepository, now });
  return { accounts, sessions, friends, gameStats, administration, registrationInvitations, invitationCodes };
}
