import { parseArgs } from 'node:util';
import { publicError } from '@ticktale/communication';
import { disableAccount } from './administrator.js';
import { readServerConfig } from '../../infrastructure/env.js';

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { username: { type: 'string' } }, strict: true });
  if (!values.username) throw new Error('Usage: pnpm account:disable --username USER');
  const profile = await disableAccount(readServerConfig(), values.username);
  console.log(`Account disabled: ${profile.username}`);
}

void main().catch(error => {
  const safe = publicError(error);
  console.error(error instanceof Error && error.message.startsWith('Usage:') ? error.message : `${safe.code}: ${safe.message}`);
  process.exitCode = 1;
});
