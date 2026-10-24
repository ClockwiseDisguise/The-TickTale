declare const brand: unique symbol;

export type Brand<TValue, TName extends string> = TValue & {
  readonly [brand]: TName;
};

/**
 * 项目里的两层身份：
 *
 * - **局内**：座位号（`Player.seat`）。独一无二，开局定死，永不重排
 *   （ProjectStructure.md §15 约束 9）—— 规则上它就是简单、不会变的，
 *   所以事件、决策、跨层引用都能直接拿它当键。局中换人 = 房间层把账号和
 *   座位重新绑一下，核心层完全不知情。
 * - **跨局**：`AccountId`，由 `packages/accounts` 管。放这里只是当作和
 *   `RoomId` 一样的公共词汇；账号怎么对应到座位是大厅的事，开局时冻结成
 *   一张座位表交给引擎。
 */
export type AccountId = Brand<string, 'AccountId'>;

export type RoomId = Brand<string, 'RoomId'>;
export type GameId = Brand<string, 'GameId'>;
