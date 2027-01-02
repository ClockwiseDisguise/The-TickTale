import { serverText } from './i18n';

export class HttpFailure extends Error {
  // Keep the original for forms that remain mounted when the language changes.
  constructor(readonly serverMessage: string, readonly status: number, readonly code?: string, readonly retryAfterMs?: number) {
    super(serverText(serverMessage, code));
  }
}

type UnauthorizedHandler = (failure: HttpFailure) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
/** 会话失效只在下一次真实请求被拒时暴露，不做后台轮询。 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void { unauthorizedHandler = handler; }
export async function http<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', notifyUnauthorized = true, allowEmpty = false, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, signal, credentials: 'include', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON bodies are reported below */ }
  if (!response.ok) {
    const error = data && typeof data === 'object' && 'error' in data ? data.error : null;
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
    const failure = new HttpFailure(error && typeof error === 'object' && 'message' in error ? String(error.message) : `请求失败（${response.status}），请重试。`, response.status, code, error && typeof error === 'object' && 'retryAfterMs' in error ? Number(error.retryAfterMs) : response.headers.get('Retry-After') ? Number(response.headers.get('Retry-After')) * 1000 : undefined);
    // 登录失败（invalid-credentials）不是会话失效，不能据此踢人。
    if (notifyUnauthorized && !signal?.aborted && failure.status === 401 && (failure.code === 'unauthenticated' || failure.code === 'session-replaced')) unauthorizedHandler?.(failure);
    throw failure;
  }
  if (data === null) {
    // 204（如删除引用）没有响应体，调用方自己决定如何处理。
    if (allowEmpty && response.status === 204) return undefined as T;
    throw new HttpFailure(`服务响应异常（HTTP ${response.status}），请稍后重试或联系管理员。`, response.status);
  }
  return data as T;
}
