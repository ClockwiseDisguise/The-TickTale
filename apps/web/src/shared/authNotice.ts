const AUTH_NOTICE_KEY = 'ticktale.auth-notice.v1';

export function setAuthNotice(message: string): void {
  try { sessionStorage.setItem(AUTH_NOTICE_KEY, message); } catch { /* The login page still works without a stored notice. */ }
}

/** 读取并清除一次性提示，避免每次进入登录页重复展示。 */
export function takeAuthNotice(): string {
  try {
    const message = sessionStorage.getItem(AUTH_NOTICE_KEY) ?? '';
    if (message) sessionStorage.removeItem(AUTH_NOTICE_KEY);
    return message;
  } catch { return ''; }
}
