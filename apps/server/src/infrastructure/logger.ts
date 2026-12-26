import { randomUUID } from 'node:crypto';

const sqlStates = new Set(['23505', '23503', '23514', '40001', '40P01', '57014', '08006']);
interface SafeFailure {
  readonly errorId: string;
  readonly category: 'database' | 'internal';
  readonly sqlState?: string;
}
const sanitized = new WeakSet<object>();

export function safeFailure(error: unknown): SafeFailure {
  // 只接受本模块创建并冻结的日志对象，不能凭同名字段绕过过滤。
  if (error && typeof error === 'object' && sanitized.has(error)) return error as SafeFailure;
  let current = error;
  let sqlState: string | undefined;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i++) {
    try {
      const code = Object.getOwnPropertyDescriptor(current, 'code')?.value;
      if (typeof code === 'string' && sqlStates.has(code)) {
        sqlState = code;
        break;
      }
      current = Object.getOwnPropertyDescriptor(current, 'cause')?.value;
    } catch {
      break;
    }
  }
  const failure: SafeFailure = Object.freeze(sqlState
    ? { errorId: randomUUID(), category: 'database', sqlState }
    : { errorId: randomUUID(), category: 'internal' });
  sanitized.add(failure);
  return failure;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

export const consoleLogger: Logger = {
  info: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message, error) => console.error(message, safeFailure(error)),
};
