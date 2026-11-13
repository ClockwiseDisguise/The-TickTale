import { describe, expect, it } from 'vitest';
import { baron, characterName, createOfficialRegistry, } from '../src/index.js';
describe('男爵', () => {
  it('爪牙，没有行动槽位，只声明准备期 +2 外来者', () => {
    expect(baron.team).toBe('minion');
    expect(baron.order).toBeUndefined();
    expect(baron.firstNightOrder).toBeUndefined();
    expect(baron.setup).toEqual({
      outsiderDelta: 2
    });
    expect(baron.hooks.onSetup).toBeTypeOf('function');
  });
  it('注册进官方清单并带上中文名', () => {
    expect(createOfficialRegistry().get('baron')).toBe(baron);
    expect(characterName('baron')).toBe('男爵');
  });
});
