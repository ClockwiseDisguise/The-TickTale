export type AccountErrorCode =
  | 'invalid-username'
  | 'invalid-email'
  | 'invalid-display-name'
  | 'invalid-avatar'
  | 'invalid-avatar-frame'
  | 'avatar-frame-not-found'
  | 'avatar-frame-disabled'
  | 'invalid-bubble-theme'
  | 'bubble-theme-not-found'
  | 'bubble-theme-disabled'
  | 'invalid-card-back'
  | 'card-back-not-found'
  | 'card-back-disabled'
  | 'invalid-password'
  | 'invalid-invitation-config'
  | 'invitation-invalid'
  | 'invitation-not-found'
  | 'admission-invalid'
  | 'admission-incomplete'
  | 'admission-mismatch'
  | 'admission-plugin-not-found'
  | 'admission-already-used'
  | 'admission-rate-limited'
  | 'admission-unavailable'
  | 'username-taken'
  | 'email-taken'
  | 'invalid-credentials'
  | 'account-unavailable'
  | 'session-conflict'
  | 'invalid-request'
  | 'invalid-configuration'
  | 'invalid-friend-search'
  | 'invalid-friend-request'
  | 'invalid-friend-remark'
  | 'cannot-add-self'
  | 'account-not-found'
  | 'already-friends'
  | 'not-friends'
  | 'friend-limit-reached'
  | 'friend-request-exists'
  | 'friend-request-limit-reached'
  | 'friend-request-not-found'
  | 'game-record-not-found'
  | 'game-record-forbidden'
  | 'favorite-limit-reached'
  | 'invalid-ai-settings'
  | 'ai-settings-unavailable'
  | 'ai-settings-unreadable'
  | 'invalid-ai-preset'
  | 'ai-preset-not-found'
  | 'ai-preset-limit-reached'
  | 'invalid-script'
  | 'script-not-found'
  | 'version-conflict'
  | 'script-forbidden'
  | 'script-limit-reached';

/** 可预期的领域失败。调用方按 code 映射响应，不从 message 猜原因；敏感输入不进消息。 */
export class AccountError extends Error {
  constructor(
    readonly code: AccountErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AccountError';
  }
}
