import { describe, expect, it } from 'vitest';
import type { NightContext } from '../src/night/night-context.js';
import type { NightAction } from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import type { PluginState } from '../src/plugin/plugin-state.js';

describe('NightContext contract', () => {
  it('is a PluginContext plus the 1-based night ordinal', () => {
    type NightIsPlugin = NightContext extends PluginContext ? true : false;
    const nightIsPlugin: NightIsPlugin = true;
    expect(nightIsPlugin).toBe(true);

    type ContextHasNightNumber = 'nightNumber' extends keyof NightContext
      ? true
      : false;
    const contextHasNightNumber: ContextHasNightNumber = true;
    expect(contextHasNightNumber).toBe(true);

    type NightNumberIsNumber = NightContext['nightNumber'] extends number
      ? true
      : false;
    const nightNumberIsNumber: NightNumberIsNumber = true;
    expect(nightNumberIsNumber).toBe(true);

    type PluginHasNightNumber = 'nightNumber' extends keyof PluginContext
      ? true
      : false;
    const pluginHasNightNumber: PluginHasNightNumber = false;
    expect(pluginHasNightNumber).toBe(false);
  });

  it('keeps hooks written against the plain PluginContext compatible', () => {
    // 夜晚钩子收到的是 NightContext；参数逆变让"按更宽的 PluginContext
    // 声明"的钩子依然能赋值过去，所以现有角色不用改就能继续编译。
    const plainHook = async (_ctx: PluginContext): Promise<void> => {};
    const nightHook: NightAction = plainHook;
    expect(nightHook).toBeTypeOf('function');
  });

  it('exposes the shared PluginState, not a per-character subtype', () => {
    type ContextState = NightContext['state'];
    type StateIsPluginState = ContextState extends PluginState ? true : false;
    const stateIsPluginState: StateIsPluginState = true;
    expect(stateIsPluginState).toBe(true);

    // 自定义字段能写（索引签名），但读出来是 unknown，用前要收窄。
    const state: ContextState = {};
    state.borrowedFrom = 4;
    const raw: unknown = state.borrowedFrom;
    expect(typeof raw).toBe('number');
  });
});
