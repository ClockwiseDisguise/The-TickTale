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
    // Night hooks receive a NightContext; parameter contravariance lets a
    // hook declared against the wider PluginContext stay assignable, so
    // existing characters keep compiling untouched.
    const plainHook = async (_ctx: PluginContext): Promise<void> => {};
    const nightHook: NightAction = plainHook;
    expect(nightHook).toBeTypeOf('function');
  });

  it('narrows plugin state through the type parameter', () => {
    interface BorrowedState extends PluginState {
      borrowedFrom: number;
    }

    type ContextState = NightContext<BorrowedState>['state'];
    const narrowed: ContextState = { borrowedFrom: 4 };
    expect(narrowed.borrowedFrom).toBe(4);
  });
});
