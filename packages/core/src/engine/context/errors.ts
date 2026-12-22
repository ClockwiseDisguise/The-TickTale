/** 引擎接线的上下文工厂自身的错误：座位/角色/插件状态对不上，或选择答案形状不对。 */
export class EngineContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineContextError';
  }
}
