import {
  accountProfileSchema, aiPresetListResponseSchema, aiSettingsResponseSchema, aiSettingsTestResponseSchema,
  avatarFrameListResponseSchema, bubbleThemeListResponseSchema, captchaResponseSchema, cardBackListResponseSchema,
  deleteAiSettingsResponseSchema, loginResponseSchema, publicAccountProfileResponseSchema, publicConfigSchema,
  updateAiTrialModeResponseSchema,
  type CaptchaChallenge, type PublicAccountProfileDto, type PublicConfigDto, type RegisterWithOptionalCaptcha, type TestAiSettingsRequest,
  type UpdateAiSettingsRequest, type UpdateAiTrialModeRequest,
} from '@ticktale/protocol';
import type { ProfilePatch, PublicPlayerProfile, PublicUserProfile, UserProfile } from '../../shared/types';
import { http, HttpFailure } from '../../shared/network';
import { remoteProfile } from '../../shared/sessionApi';

const BROWSER_KEY = 'ticktale.browser.v1';

/** 同一浏览器标签页共享；登录时用于区分“另一台设备”和“新开一个标签页”。 */
function browserScopedId(): string | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const saved = localStorage.getItem(BROWSER_KEY);
    if (saved && /^[A-Za-z0-9_-]{16,128}$/.test(saved)) return saved;
    const created = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replaceAll('-', '')
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(BROWSER_KEY, created);
    return created;
  } catch { return undefined; }
}

function publicProfile(profile: PublicAccountProfileDto): PublicUserProfile {
  return {
    id: profile.id, username: profile.username, displayName: profile.displayName,
    avatar: profile.avatar ?? undefined, avatarFrameId: profile.avatarFrameId ?? undefined,
    bubbleThemeId: profile.bubbleThemeId ?? undefined,
    createdAt: profile.createdAt,
  };
}
/** 返回 null 表示账号不存在或不可用；recordsHidden 只影响汇总统计，基本信息照常展示。 */
export async function remotePlayerProfile(accountId: string): Promise<PublicPlayerProfile | null> {
  const result = publicAccountProfileResponseSchema.parse(
    await http(`/accounts/${encodeURIComponent(accountId)}/profile`, undefined, 'GET'),
  );
  return result.visible ? { profile: publicProfile(result.profile), recordsHidden: result.recordsHidden } : null;
}
export async function remoteUpdateProfile(profile: UserProfile, patch: ProfilePatch): Promise<UserProfile> {
  const updated = patch.avatar !== undefined
    ? await http('/accounts/me/avatar', { avatar: patch.avatar })
    : patch.displayName !== undefined
      ? await http('/accounts/me', { displayName: patch.displayName }, 'PATCH')
      : patch.avatarFrameId !== undefined
        ? await http('/accounts/me/avatar-frame', { avatarFrameId: patch.avatarFrameId }, 'PATCH')
        : patch.bubbleThemeId !== undefined
          ? await http('/accounts/me/bubble-theme', { bubbleThemeId: patch.bubbleThemeId }, 'PATCH')
          : patch.cardBackId !== undefined
            ? await http('/accounts/me/card-back', { cardBackId: patch.cardBackId }, 'PATCH')
            : patch.loadingAnimation !== undefined
              ? await http('/accounts/me/loading-animation', { loadingAnimation: patch.loadingAnimation }, 'PATCH')
              : await http('/accounts/me/records-visibility', { recordsVisibility: patch.recordsVisibility }, 'PATCH');
  const next = remoteProfile(accountProfileSchema.parse(updated));
  if (next.id !== profile.id) throw new HttpFailure('登录账号已变化，请重新登录', 401);
  return next;
}
export async function remoteMarkTutorialSeen(): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/accounts/me/tutorial-seen', {}, 'POST')));
}
export const listAvatarFrames = async () => avatarFrameListResponseSchema.parse(await http('/avatar-frames'));
export const listBubbleThemes = async () => bubbleThemeListResponseSchema.parse(await http('/bubble-themes'));
export const listCardBacks = async () => cardBackListResponseSchema.parse(await http('/card-backs'));
export const listAvailableAiPresets = async () => aiPresetListResponseSchema.parse(await http('/ai-presets'));
export const getAiSettings = async () => aiSettingsResponseSchema.parse(await http('/accounts/me/ai-settings'));
export const updateAiSettings = async (input: UpdateAiSettingsRequest) => aiSettingsResponseSchema.parse(await http('/accounts/me/ai-settings', input, 'PUT'));
export const updateAiTrialMode = async (input: UpdateAiTrialModeRequest) => updateAiTrialModeResponseSchema.parse(await http('/accounts/me/ai-settings/mode', input, 'PUT'));
export const testAiSettings = async (input: TestAiSettingsRequest) => aiSettingsTestResponseSchema.parse(await http('/accounts/me/ai-settings/test', input, 'POST'));
export const clearAiSettings = async () => deleteAiSettingsResponseSchema.parse(await http('/accounts/me/ai-settings', undefined, 'DELETE'));

export async function remoteLogin(username: string, password: string, captchaId?: string, captcha?: string): Promise<UserProfile> {
  const browserId = browserScopedId();
  const grant = loginResponseSchema.parse(await http('/auth/login', {
    username: username.trim(), password, captchaId, captcha, ...(browserId ? { browserId } : {}),
  }));
  return remoteProfile(grant.profile);
}
export async function remoteRegister(input: RegisterWithOptionalCaptcha): Promise<UserProfile> {
  return remoteProfile(accountProfileSchema.parse(await http('/auth/register', input)));
}
export async function remoteLogout(): Promise<void> { await http('/auth/logout', {}); }

export async function getCaptcha(): Promise<CaptchaChallenge | null> {
  const result = captchaResponseSchema.parse(await http('/auth/captcha'));
  return 'enabled' in result ? null : result;
}
export const getCapabilities = async (): Promise<PublicConfigDto> => publicConfigSchema.parse(await http('/config'));
