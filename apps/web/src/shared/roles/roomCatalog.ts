import { tableRoles } from '@ticktale/core';
import { CATEGORY_NAMES, roleById, type Role } from './catalog';

// 对局中可以展示这些角色，但剧本编辑器、预设和人数配比仍仅使用剧本角色。
export const extraRoles = tableRoles.map(role => ({ ...role, icon: `/char-avatar/${role.icon}.webp` }));
export type ExtraRole = typeof extraRoles[number];
export type RoomRole = Role | ExtraRole;
export const ROOM_CATEGORY_NAMES = { ...CATEGORY_NAMES, traveler: '旅行者', fabled: '传奇' };

const byKey = new Map(extraRoles.map(role => [role.id, role]));
export const extraRoleById = (id?: string) => id ? byKey.get(id.toLowerCase()) : undefined;
export const roomRoleById = (id?: string): RoomRole | undefined => extraRoleById(id) ?? roleById(id);
