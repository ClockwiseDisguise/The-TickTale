/** 人设头像按 id 白名单映射；未知或缺失的人设退回座位号/首字占位。 */
const avatars = new Set([
  'cold-recorder', 'haughty-miss', 'lazy-slacker', 'old-letter', 'pink-elf', 'smiling-fox', 'timid-canary',
]);

export function personaAvatar(id: string | undefined): string | undefined {
  return id !== undefined && avatars.has(id) ? `/persona-avatar/${id}.webp` : undefined;
}