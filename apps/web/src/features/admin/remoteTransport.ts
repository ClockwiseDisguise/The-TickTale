import { adminAccountListResponseSchema, adminAccountResponseSchema, adminAiPresetListResponseSchema, adminAvatarFrameListResponseSchema, adminBubbleThemeListResponseSchema, adminRoomListResponseSchema, adminRoomResponseSchema, adminServerStatusResponseSchema, aiPresetResponseSchema, avatarFrameResponseSchema, bubbleThemeResponseSchema, deleteAiPresetResponseSchema, deleteAvatarFrameResponseSchema, deleteBubbleThemeResponseSchema, invitationCodeListResponseSchema, invitationCodeResponseSchema } from '@ticktale/protocol';
import type { AdminAccountListRequest, AdminRoomListRequest, InvitationCodeListRequest, CreateAiPresetRequest, CreateAvatarFrameRequest, CreateBubbleThemeRequest, CreateInvitationCodeRequest, ReplaceBubbleThemeImageRequest, UpdateAiPresetRequest, UpdateAvatarFrameRequest, UpdateBubbleThemeRequest } from '@ticktale/protocol';
import { http } from '../../shared/network';

function query(input: AdminAccountListRequest | AdminRoomListRequest | InvitationCodeListRequest) {
  return new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)])).toString();
}
export const getServerStatus = async () => adminServerStatusResponseSchema.parse(await http('/admin/status')).status;
export const listAccounts = async (input: AdminAccountListRequest) => adminAccountListResponseSchema.parse(await http(`/admin/accounts?${query(input)}`));
export const listRooms = async (input: AdminRoomListRequest) => adminRoomListResponseSchema.parse(await http(`/admin/rooms?${query(input)}`));
export const updateAccountStatus = async (id: string, status: 'active' | 'disabled') => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/status`, { status }, 'PATCH'));
export const updateAccountEmail = async (id: string, email: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/email`, { email }, 'PATCH'));
export const resetAccountPassword = async (id: string, password: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/reset-password`, { password }));
export const closeRoom = async (id: string) => adminRoomResponseSchema.parse(await http(`/admin/rooms/${encodeURIComponent(id)}/close`, {}));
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
