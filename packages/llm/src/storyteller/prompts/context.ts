import type { GrimoireSeat, Team } from '@ticktale/core';

export interface PromptScriptRole {
  readonly id: string;
  readonly name?: string;
  readonly team?: Team;
}

/**
 * 可选的对局上下文。当前由调用方决定是否提供；server 接线不在提示词层内完成。
 * 所有字段都会经过白名单投影，不能直接传入引擎对象。
 */
export interface StorytellerPromptContext {
  readonly phase?: 'setup' | 'night' | 'day';
  readonly night?: number;
  readonly day?: number;
  readonly players?: readonly GrimoireSeat[];
  readonly scriptRoles?: readonly PromptScriptRole[];
  readonly publicFacts?: readonly string[];
}
