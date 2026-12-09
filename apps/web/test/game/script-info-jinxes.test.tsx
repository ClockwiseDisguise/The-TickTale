// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import { playerSnapshot } from '../fixtures/snapshots';

afterEach(cleanup);

describe('ScriptInfo jinx rules section', () => {
  it('displays matching jinx rules in a flat list when both participants are in the script', () => {
    const base = playerSnapshot();
    const snapshot = {
      ...base,
      script: {
        ...base.script!,
        roles: [...base.script!.roles, 'Cerenovus', 'Goblin', 'Alchemist', 'Widow'],
      },
    };
    render(<ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />);
    expect(screen.getByRole('button', { name: /相克规则/ })).toBeTruthy();
    expect(document.body.textContent).toContain('洗脑师可以要求玩家疯狂地证明自己是哥布林');
    expect(document.body.textContent).toContain('炼金术士拥有寡妇能力时');
  });

  it('hides the jinx rules section when no jinx rules apply to the script', () => {
    const snapshot = playerSnapshot();
    render(<ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />);
    expect(screen.queryByRole('button', { name: /相克规则/ })).toBeNull();
  });
});
