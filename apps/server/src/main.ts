import { once } from 'node:events';
import { createServer } from './server.js';
import { readServerConfig } from './infrastructure/env.js';
import { consoleLogger } from './infrastructure/logger.js';
async function main(): Promise<void> {
  // A dev restart may arrive while migrations are still running. Finish opening
  // the container before closing it, even if we never reach listen().
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.argv.includes('--dev-ipc')) {
    process.once('disconnect', stop);
    if (!process.connected) return;
  }
  const config = readServerConfig();
  const server = await createServer({ config });
  try {
    if (shutdown.signal.aborted) return;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => { server.off('error', reject); resolve(); });
    });
    consoleLogger.info(`ticktale server listening on http://${config.host}:${config.port} (${config.storage})`);
    if (!shutdown.signal.aborted) await once(shutdown.signal, 'abort');
  } finally {
    const deadline = setTimeout(() => {
      if (config.storage !== 'pglite') process.exit(1);
      consoleLogger.warn('server shutdown still waiting for PGlite cleanup');
    }, 10_000);
    deadline.unref();
    try {
      await server.shutdown();
      consoleLogger.info('ticktale server stopped');
    } finally { clearTimeout(deadline); }
  }
}
void main().catch(error => { consoleLogger.error('ticktale server failed', error); process.exitCode = 1; })
  .finally(() => { if (process.connected) process.disconnect(); });
