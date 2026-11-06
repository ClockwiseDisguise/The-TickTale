import type { AccountProfile, RegistrationInput } from '@ticktale/accounts';
import { createAccountContainer } from './composition/container.js';
import type { ServerConfig } from './config/env.js';
import { consoleLogger, type Logger } from './logger.js';

export async function createAdministrator(config: ServerConfig, input: RegistrationInput, logger: Logger = consoleLogger): Promise<AccountProfile> {
  if (config.storage === 'memory' || (config.storage === 'pglite' && (!config.dataDir || config.dataDir.startsWith('memory:')))) {
    throw new Error('Account creation requires persistent storage. Use TICKTALE_STORAGE=pglite with TICKTALE_PGLITE_DATA_DIR, or database.');
  }
  const container = await createAccountContainer(config, logger);
  try { return await container.accounts.register(input); }
  finally { await container.close(); }
}
