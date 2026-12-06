import {expect,it} from 'vitest';
import * as rules from '../src/interaction-rules.js';
it('ships fifteen versioned public rules, with seven pending pairs and no executable policy',()=>{
  expect(rules.interactionDescriptions).toHaveLength(15);
  expect(new Set(rules.interactionDescriptions.map(rule=>rule.id)).size).toBe(15);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='unsupported')).toHaveLength(7);
  const rule=rules.getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse','sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(()=>rules.getInteractionDescription('missing')).toThrow();
});
