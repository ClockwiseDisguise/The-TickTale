import {expect,it} from 'vitest';
import * as rules from '../src/interaction-rules.js';
it('ships eighteen versioned public rules, with ten pending pairs and no executable policy',()=>{
  expect(rules.interactionDescriptions).toHaveLength(18);
  expect(new Set(rules.interactionDescriptions.map(rule=>rule.id)).size).toBe(18);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='unsupported')).toHaveLength(10);
  const rule=rules.getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse','sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(()=>rules.getInteractionDescription('missing')).toThrow();
});
