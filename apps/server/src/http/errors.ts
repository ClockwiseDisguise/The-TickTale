import type { ApiErrorCode } from '@ticktale/protocol';

/** HTTP 层错误；code 必须来自协议枚举，路由不从底层异常文本推断响应。 */
export class HttpError extends Error {
  override readonly name = 'HttpError';

  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}
