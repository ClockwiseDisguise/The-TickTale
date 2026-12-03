/** AI 头像独立于人设；编号同时供服务端分配和前端查找静态资源。 */
export const AI_AVATAR_IDS: readonly number[] = Object.freeze(Array.from({ length: 11 }, (_, index) => index + 1));

export function aiAvatarUrl(id: number | undefined): string | undefined {
  return id !== undefined && AI_AVATAR_IDS.includes(id) ? `/persona-avatar/${id}.${id === 11 ? 'webp' : 'jpg'}` : undefined;
}
