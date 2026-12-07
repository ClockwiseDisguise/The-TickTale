import {expect,it} from 'vitest';
import * as rules from '../src/interaction-rules.js';
it('ships thirty-two versioned public rules, with twenty pending pairs and no executable policy',()=>{
  expect(rules.interactionDescriptions).toHaveLength(32);
  expect(new Set(rules.interactionDescriptions.map(rule=>rule.id)).size).toBe(32);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='unsupported')).toHaveLength(20);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='automatic')).toHaveLength(10);
  const rule=rules.getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse','sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(()=>rules.getInteractionDescription('missing')).toThrow();
});
