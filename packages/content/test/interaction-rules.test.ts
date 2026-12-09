import {expect,it} from 'vitest';
import * as rules from '../src/interaction-rules.js';
it('ships versioned public rules with explicit support boundaries and no executable policy',()=>{
  expect(rules.interactionDescriptions.length).toBeGreaterThan(0);
  expect(new Set(rules.interactionDescriptions.map(rule=>rule.id)).size).toBe(rules.interactionDescriptions.length);
  const rule=rules.getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse','sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(()=>rules.getInteractionDescription('missing')).toThrow();
});
