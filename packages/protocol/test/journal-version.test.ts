import { expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../src/version.js';
it('hard breaks the removed log wire contract with version five', () => expect(PROTOCOL_VERSION).toBe(5));
