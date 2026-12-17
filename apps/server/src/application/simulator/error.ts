import type { ApiErrorCode } from '@ticktale/protocol';

export class SinglePlayerError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode) {
    super(code);
  }
}
