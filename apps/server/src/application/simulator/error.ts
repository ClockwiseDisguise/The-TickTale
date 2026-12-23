import type { ApiErrorCode } from '@ticktale/protocol';

export class SinglePlayerError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode) {
    super(code);
  }
}

/** 批次已有部分操作通过了房间校验，需要先恢复上一次存档再接受写入。 */
export class PartialVoteError extends Error {}
