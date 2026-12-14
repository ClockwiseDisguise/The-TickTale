import type { AccountProfile, AccountRole, AdminAccountProfile, RegistrationInput } from '@ticktale/accounts';
import { createAccountContainer } from '../../infrastructure/account-container.js';
import type { ServerConfig } from '../../infrastructure/env.js';
import { consoleLogger, type Logger } from '../../infrastructure/logger.js';

function requirePersistentStorage(config: ServerConfig, operation: 'creation' | 'disable' | 'role change'): void {
  if (config.storage === 'memory' || (config.storage === 'pglite' && (!config.dataDir || config.dataDir.startsWith('memory:')))) {
    throw new Error(`Account ${operation} requires persistent storage. Use TICKTALE_STORAGE=pglite with TICKTALE_PGLITE_DATA_DIR, or database.`);
  }
}

/** 运维命令是受信入口：不经过注册准入，强制装配 open 插件只为完成建号。 */
export async function createAdministrator(config: ServerConfig, input: Omit<RegistrationInput, 'admission'>, logger: Logger = consoleLogger): Promise<AccountProfile> {
  requirePersistentStorage(config, 'creation');
  const provisioningConfig: ServerConfig = {
    ...config,
    registrationPlugins: [...new Set([...config.registrationPlugins, 'open'])],
  };
  const container = await createAccountContainer(provisioningConfig, logger, { skipAdmissionWarning: true });
  try {
    return await container.accounts.register({
      ...input,
      admission: { pluginId: 'open', credentials: {} },
    });
  } finally { await container.close(); }
}

/** 停用只走运维命令或管理员路由；重复执行会把遗留的待处理申请一并清掉。 */
export async function disableAccount(config: ServerConfig, username: string, logger: Logger = consoleLogger): Promise<AccountProfile> {
  requirePersistentStorage(config, 'disable');
  const container = await createAccountContainer(config, logger);
  try { return await container.administration.disableByUsername(username); }
  finally { await container.close(); }
}

/** 角色变更只走运维命令，不提供 HTTP 入口。 */
export async function setAccountRole(
  config: ServerConfig,
  username: string,
  role: AccountRole,
  logger: Logger = consoleLogger,
): Promise<AdminAccountProfile> {
  requirePersistentStorage(config, 'role change');
  const container = await createAccountContainer(config, logger);
  try { return await container.administration.setRoleByUsername(username, role); }
  finally { await container.close(); }
}
