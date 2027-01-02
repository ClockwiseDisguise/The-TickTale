import { adjustAccountAiTrialResponseSchema, adminAccountListResponseSchema, adminAccountResponseSchema, adminAdmissionPluginListResponseSchema, adminAdmissionPluginResponseSchema, adminAiPresetListResponseSchema, adminAiTrialOverviewSchema, adminAvatarFrameListResponseSchema, adminBubbleThemeListResponseSchema, adminCaptchaSettingsSchema, adminCardBackListResponseSchema, adminRoomListResponseSchema, adminRoomResponseSchema, adminServerStatusResponseSchema, aiPresetResponseSchema, aiSettingsTestResponseSchema, avatarFrameResponseSchema, bubbleThemeResponseSchema, cardBackResponseSchema, deleteAiPresetResponseSchema, deleteAvatarFrameResponseSchema, deleteBubbleThemeResponseSchema, deleteCardBackResponseSchema, invitationCodeListResponseSchema, invitationCodeResponseSchema } from '@ticktale/protocol';
import { adminNoticeListSchema, adminNoticeSchema, type AdminNotice, type NoticeInput } from '@ticktale/protocol';
import type { AdjustAccountAiTrialRequest, AdminAccountListRequest, AdminRoomListRequest, InvitationCodeListRequest, CreateAiPresetRequest, CreateAvatarFrameRequest, CreateBubbleThemeRequest, CreateCardBackRequest, CreateInvitationCodeRequest, ReplaceBubbleThemeImageRequest, ReplaceCardBackImageRequest, TestAdminAiTrialConfigRequest, UpdateAdmissionPluginRequest, UpdateAdminAiTrialConfigRequest, UpdateAiPresetRequest, UpdateAvatarFrameRequest, UpdateBubbleThemeRequest, UpdateCardBackRequest } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { adminRoomHistoryResponseSchema, type AdminRoomHistoryRequest } from '@ticktale/protocol';

function query(input: AdminAccountListRequest | AdminRoomListRequest | AdminRoomHistoryRequest | InvitationCodeListRequest) {
  return new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)])).toString();
}
export const getServerStatus = async () => adminServerStatusResponseSchema.parse(await http('/admin/status')).status;
export const listAccounts = async (input: AdminAccountListRequest) => adminAccountListResponseSchema.parse(await http(`/admin/accounts?${query(input)}`));
export const listRooms = async (input: AdminRoomListRequest) => adminRoomListResponseSchema.parse(await http(`/admin/rooms?${query(input)}`));
export const updateAccountStatus = async (id: string, status: 'active' | 'disabled') => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/status`, { status }, 'PATCH'));
export const updateAccountEmail = async (id: string, email: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/email`, { email }, 'PATCH'));
export const resetAccountPassword = async (id: string, password: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/reset-password`, { password }));
export const listRoomHistory = async (input: AdminRoomHistoryRequest) => adminRoomHistoryResponseSchema.parse(await http(`/admin/rooms/history?${query(input)}`));
export const closeRoom = async (id: string, instance?: string) => adminRoomResponseSchema.parse(
  await http(`/admin/rooms/${encodeURIComponent(id)}/close${instance ? '?instanceId=' + encodeURIComponent(instance) : ''}`, {}));
export const listAiPresets = async () => adminAiPresetListResponseSchema.parse(await http('/admin/ai-presets'));
export const createAiPreset = async (input: CreateAiPresetRequest) => aiPresetResponseSchema.parse(await http('/admin/ai-presets', input));
export const updateAiPreset = async (id: string, input: UpdateAiPresetRequest) => aiPresetResponseSchema.parse(await http(`/admin/ai-presets/${encodeURIComponent(id)}`, input, 'PATCH'));
export const deleteAiPreset = async (id: string) => deleteAiPresetResponseSchema.parse(await http(`/admin/ai-presets/${encodeURIComponent(id)}`, undefined, 'DELETE'));
export const disableAiPreset = async (id: string) => aiPresetResponseSchema.parse(await http(`/admin/ai-presets/${encodeURIComponent(id)}/disable`, {}));
export const enableAiPreset = async (id: string) => aiPresetResponseSchema.parse(await http(`/admin/ai-presets/${encodeURIComponent(id)}/enable`, {}));
export const listInvitationCodes = async (input: InvitationCodeListRequest) => invitationCodeListResponseSchema.parse(await http(`/admin/invitations?${query(input)}`));
export const createInvitationCode = async (input: CreateInvitationCodeRequest) => invitationCodeResponseSchema.parse(await http('/admin/invitations', input));
export const revokeInvitationCode = async (id: string) => invitationCodeResponseSchema.parse(await http(`/admin/invitations/${encodeURIComponent(id)}/revoke`, {}));
export const listAvatarFrames = async () => adminAvatarFrameListResponseSchema.parse(await http('/admin/avatar-frames'));
export const createAvatarFrame = async (input: CreateAvatarFrameRequest) => avatarFrameResponseSchema.parse(await http('/admin/avatar-frames', input));
export const updateAvatarFrame = async (id: string, input: UpdateAvatarFrameRequest) => avatarFrameResponseSchema.parse(await http(`/admin/avatar-frames/${encodeURIComponent(id)}`, input, 'PATCH'));
export const replaceAvatarFrameImage = async (id: string, image: string) => avatarFrameResponseSchema.parse(await http(`/admin/avatar-frames/${encodeURIComponent(id)}/image`, { image }, 'PUT'));
export const deleteAvatarFrame = async (id: string) => deleteAvatarFrameResponseSchema.parse(await http(`/admin/avatar-frames/${encodeURIComponent(id)}`, undefined, 'DELETE'));
export const listBubbleThemes = async () => adminBubbleThemeListResponseSchema.parse(await http('/admin/bubble-themes'));
export const createBubbleTheme = async (input: CreateBubbleThemeRequest) => bubbleThemeResponseSchema.parse(await http('/admin/bubble-themes', input));
export const updateBubbleTheme = async (id: string, input: UpdateBubbleThemeRequest) => bubbleThemeResponseSchema.parse(await http(`/admin/bubble-themes/${encodeURIComponent(id)}`, input, 'PATCH'));
export const replaceBubbleThemeImage = async (id: string, input: ReplaceBubbleThemeImageRequest) => bubbleThemeResponseSchema.parse(await http(`/admin/bubble-themes/${encodeURIComponent(id)}/image`, input, 'PUT'));
export const deleteBubbleTheme = async (id: string) => deleteBubbleThemeResponseSchema.parse(await http(`/admin/bubble-themes/${encodeURIComponent(id)}`, undefined, 'DELETE'));
export const listCardBacks = async () => adminCardBackListResponseSchema.parse(await http('/admin/card-backs'));
export const createCardBack = async (input: CreateCardBackRequest) => cardBackResponseSchema.parse(await http('/admin/card-backs', input));
export const updateCardBack = async (id: string, input: UpdateCardBackRequest) => cardBackResponseSchema.parse(await http(`/admin/card-backs/${encodeURIComponent(id)}`, input, 'PATCH'));
export const replaceCardBackImage = async (id: string, input: ReplaceCardBackImageRequest) => cardBackResponseSchema.parse(await http(`/admin/card-backs/${encodeURIComponent(id)}/image`, input, 'PUT'));
export const deleteCardBack = async (id: string) => deleteCardBackResponseSchema.parse(await http(`/admin/card-backs/${encodeURIComponent(id)}`, undefined, 'DELETE'));
export const listAdmissionPlugins = async () => adminAdmissionPluginListResponseSchema.parse(await http('/admin/admission-plugins'));
export const updateCaptchaSettings = async (enabled: boolean) => adminCaptchaSettingsSchema.parse(await http('/admin/captcha', { enabled }, 'PATCH'));
export const updateAdmissionPlugin = async (id: string, enabled: UpdateAdmissionPluginRequest['enabled']) => adminAdmissionPluginResponseSchema.parse(await http(`/admin/admission-plugins/${encodeURIComponent(id)}`, { enabled }, 'PATCH'));
export const getAiTrialOverview = async () => adminAiTrialOverviewSchema.parse(await http('/admin/ai-trial'));
export const updateAiTrialConfig = async (input: UpdateAdminAiTrialConfigRequest) => adminAiTrialOverviewSchema.parse(await http('/admin/ai-trial', input, 'PUT'));
export const testAiTrialConfig = async (input: TestAdminAiTrialConfigRequest) => aiSettingsTestResponseSchema.parse(await http('/admin/ai-trial/test', input));
export const adjustAccountAiTrial = async (accountId: string, input: AdjustAccountAiTrialRequest) => adjustAccountAiTrialResponseSchema.parse(await http(`/admin/ai-trial/accounts/${encodeURIComponent(accountId)}`, input, 'PATCH'));

export const listNotices = async () => adminNoticeListSchema.parse(await http('/admin/notices'));
export const noticeHistory = async (id: string) => adminNoticeListSchema.parse(await http(`/admin/notices/${encodeURIComponent(id)}/history`));
export async function saveNotice(input: NoticeInput, previous?: AdminNotice) {
  const result = previous
    ? await http(`/admin/notices/${encodeURIComponent(previous.id)}`, { revision: previous.revision, input }, 'PATCH')
    : await http('/admin/notices', input);
  const saved = adminNoticeSchema.parse(result);
  window.dispatchEvent(new Event('ticktale:notices-changed'));
  return saved;
}
