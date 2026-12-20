const prefix = '#i/';
const legacyPrefix = '#invite/';

export function roomInviteUrl(token: string) {
  return location.origin + location.pathname + prefix + token;
}

/** 保留原始片段，空凭证也进入邀请页，由邀请页提示失效。 */
export function readRoomInvite(hash: string): string | undefined {
  if (hash.startsWith(prefix)) return hash.slice(prefix.length);
  if (hash.startsWith(legacyPrefix)) return hash.slice(legacyPrefix.length);
  return undefined;
}
