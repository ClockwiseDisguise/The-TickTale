import {expect,it} from 'vitest';
import * as rules from '../src/interaction-rules.js';
it('ships versioned public rules with explicit support boundaries and no executable policy',()=>{
  expect(rules.interactionDescriptions).toHaveLength(109);
  expect(new Set(rules.interactionDescriptions.map(rule=>rule.id)).size).toBe(109);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='unsupported')).toHaveLength(29);
  expect(rules.interactionDescriptions.filter(rule=>rule.support==='automatic')).toHaveLength(77);
  expect(rules.getInteractionDescription('plague-doctor-fearmonger').support).toBe('automatic');
  expect(rules.getInteractionDescription('boffin-village-idiot').support).toBe('automatic');
  expect(rules.getInteractionDescription('alchemist-summoner').support).toBe('unsupported');
  const rule=rules.getInteractionDescription('recluse-sage');
  expect(rule.participants).toEqual(['recluse','sage']);
  expect(rule.source.url).toContain('oldid=');
  expect(Object.isFrozen(rule)).toBe(true);
  expect(rule).not.toHaveProperty('hooks');
  expect(()=>rules.getInteractionDescription('missing')).toThrow();
});
