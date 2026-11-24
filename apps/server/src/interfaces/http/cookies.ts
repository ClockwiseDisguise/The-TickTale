/** Cookie 值来自服务器签发的 base64url 令牌；解析失败按未携带处理。 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    if (!value) return undefined;
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 令牌原文只进 HttpOnly Cookie；SameSite=Strict 阻断跨站写请求携带会话。 */
export function sessionCookie(name: string, token: string, expiresAt: number, secure: boolean): string {
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  return cookieParts(name, encodeURIComponent(token), maxAgeSeconds, expiresAt, secure);
}

export function clearedSessionCookie(name: string, secure: boolean): string {
  return cookieParts(name, '', 0, new Date(0).getTime(), secure);
}

function cookieParts(name: string, value: string, maxAgeSeconds: number, expiresAt: number, secure: boolean): string {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
    `Expires=${new Date(expiresAt).toUTCString()}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
