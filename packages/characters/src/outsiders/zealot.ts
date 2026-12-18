import { defineCharacter } from '../define-character.js';
import { voterIdentity, voterOptions } from '../interactions/politician/vizier.js';

// Only actual raised hands count. The voting reminder uses the owner's known role.
export const zealot = defineCharacter('zealot', '狂热者', {
  team: 'outsider',
  hooks: {
    onIdentityRegistration: voterIdentity,
    onIdentityRegistrationOptions: voterOptions,
  },
});
