import { expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../src/version.js';
it('uses version six for rooms with independent human or AI hosting', () => expect(PROTOCOL_VERSION).toBe(6));
