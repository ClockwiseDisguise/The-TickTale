const emailPattern = /^(?:[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*|"(?:[^"\\\r\n]|\\[\x20-\x7e])+")@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const validateEmail = (value: string): string | undefined => value.length <= 254 && emailPattern.test(value) ? undefined : '请输入有效的邮箱地址';
export const validateUsername = (value: string): string | undefined => /^[a-zA-Z0-9_]{4,20}$/.test(value) ? undefined : '用户名需为 4–20 位英文字母、数字或下划线';
export const validateDisplayName = (value: string): string | undefined => /^[\p{Script=Han}A-Za-z0-9_]{2,16}$/u.test(value) ? undefined : '昵称需为 2–16 个中英文、数字或下划线';
export const validatePassword = (value: string): string | undefined => [...value].length >= 8 && [...value].length <= 32 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && !/\s/.test(value) ? undefined : '密码需为 8–32 位，至少包含大写字母、小写字母和数字各一个，不可包含空格';
export const validateConfirmation = (password: string, confirmation: string): string | undefined => password === confirmation ? undefined : '两次输入的密码不一致';
export const validateCaptcha = (value: string): string | undefined => /^[A-Za-z0-9]{4,6}$/.test(value) ? undefined : '请输入图中的 4–6 位字母或数字';
export const validateAvatar = (file: {type: string; size: number}): string | undefined => !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) ? '仅支持 JPG/PNG/GIF/WebP 格式' : file.size > 2 * 1024 * 1024 ? '图片大小不可超过 2MB' : undefined;

export function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return domain ? `${name?.slice(0, 1) ?? ''}***@${domain}` : email;
}

export function lockDeadlineForIdentifier(lock: { identifier: string; until: number } | null, identifier: string): number {
  return lock?.identifier.trim().toLowerCase() === identifier.trim().toLowerCase() ? lock.until : 0;
}
