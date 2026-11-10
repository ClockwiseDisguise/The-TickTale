import { adminAccountListResponseSchema, adminAccountResponseSchema, adminRoomListResponseSchema, adminRoomResponseSchema, createRegistrationInvitationResponseSchema, registrationInvitationListResponseSchema, registrationInvitationResponseSchema, invitationCodeListResponseSchema, invitationCodeResponseSchema } from '@ticktale/protocol';
import type { AdminAccountListRequest, AdminRoomListRequest, RegistrationInvitationListRequest, CreateInvitationCodeRequest } from '@ticktale/protocol';
import { http } from '../../shared/network';

function query(input: AdminAccountListRequest | AdminRoomListRequest | RegistrationInvitationListRequest) {
  return new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)])).toString();
}
export const listAccounts = async (input: AdminAccountListRequest) => adminAccountListResponseSchema.parse(await http(`/admin/accounts?${query(input)}`));
export const listRooms = async (input: AdminRoomListRequest) => adminRoomListResponseSchema.parse(await http(`/admin/rooms?${query(input)}`));
export const updateAccountStatus = async (id: string, status: 'active' | 'disabled') => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/status`, { status }, 'PATCH'));
export const updateAccountEmail = async (id: string, email: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/email`, { email }, 'PATCH'));
export const resetAccountPassword = async (id: string, password: string) => adminAccountResponseSchema.parse(await http(`/admin/accounts/${encodeURIComponent(id)}/reset-password`, { password }));
export const closeRoom = async (id: string) => adminRoomResponseSchema.parse(await http(`/admin/rooms/${encodeURIComponent(id)}/close`, {}));
export const listRegistrationInvitations = async (input: RegistrationInvitationListRequest) => registrationInvitationListResponseSchema.parse(await http(`/admin/registration-invitations?${query(input)}`));
export const listInvitationCodes = async (input: RegistrationInvitationListRequest) => invitationCodeListResponseSchema.parse(await http(`/admin/invitations?${query(input)}`));
export const createInvitationCode = async (input: CreateInvitationCodeRequest) => invitationCodeResponseSchema.parse(await http('/admin/invitations', input));
export const revokeInvitationCode = async (id: string) => invitationCodeResponseSchema.parse(await http(`/admin/invitations/${encodeURIComponent(id)}/revoke`, {}));
export const createRegistrationInvitation = async () => createRegistrationInvitationResponseSchema.parse(await http('/admin/registration-invitations', {}));
export const revokeRegistrationInvitation = async (id: string) => registrationInvitationResponseSchema.parse(await http(`/admin/registration-invitations/${encodeURIComponent(id)}`, undefined, 'DELETE'));
