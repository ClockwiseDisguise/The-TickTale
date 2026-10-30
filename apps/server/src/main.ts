import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createCaptchaService } from './captcha/captcha-service.js';
import { createAccountContainer } from './composition/container.js';
import { readServerConfig } from './config/env.js';
import { consoleLogger } from './logger.js';

async function main(): Promise<void> {
  const config = readServerConfig();
  const container = await createAccountContainer(config, consoleLogger);
  const server = createServer(createApp({
    storage: container.storage,
    cookieName: config.cookieName,
    secureCookies: config.secureCookies,
    corsOrigins: config.corsOrigins,
    bodyLimitBytes: config.bodyLimitBytes,
    avatarBodyLimitBytes: config.avatarBodyLimitBytes,
    authRateLimit: config.authRateLimit,
    accounts: container.accounts,
    sessions: container.sessions,
    captcha: createCaptchaService(),
    logger: consoleLogger,
  }));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  consoleLogger.info(`ticktale server listening on http://${config.host}:${config.port} (${container.storage})`);

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    consoleLogger.info(`received ${signal}, shutting down`);
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    server.close(() => {
      void container.close().then(
        () => { clearTimeout(deadline); process.exit(0); },
        (error: unknown) => { consoleLogger.error('failed to close storage', error); process.exit(1); },
      );
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void main().catch((error: unknown) => {
  consoleLogger.error('ticktale server failed to start', error);
  process.exitCode = 1;
});
