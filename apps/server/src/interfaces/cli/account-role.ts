import { parseArgs } from 'node:util';
import { publicError } from '@ticktale/communication';
import { setAccountRole } from './administrator.js';
import { readServerConfig } from '../../infrastructure/env.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { username: { type: 'string' }, role: { type: 'string' } }, strict: true });
  if (!values.username || (values.role !== 'user' && values.role !== 'admin')) {
    throw new Error('Usage: pnpm account:role --username USER --role user|admin');
  }
  const profile = await setAccountRole(readServerConfig(), values.username, values.role);
  console.log(`Account role updated: ${profile.username} -> ${profile.role}`);
}

void main().catch(error => {
  const safe = publicError(error);
  console.error(error instanceof Error && error.message.startsWith('Usage:') ? error.message : `${safe.code}: ${safe.message}`);
  process.exitCode = 1;
});
