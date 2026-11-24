import { createServer } from './server.js';
import { readServerConfig } from './infrastructure/env.js';
import { consoleLogger } from './infrastructure/logger.js';
async function main(): Promise<void> {
  const config = readServerConfig();
  const server = await createServer({ config });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => { server.off('error', reject); resolve(); });
    });
  } catch (error) { await server.shutdown(); throw error; }
  consoleLogger.info(`ticktale server listening on http://${config.host}:${config.port} (${config.storage})`);
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 10_000); deadline.unref();
    void server.shutdown().then(() => { clearTimeout(deadline); }, error => { clearTimeout(deadline); consoleLogger.error('server shutdown failed', error); process.exitCode = 1; });
  };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
}
void main().catch(error => { consoleLogger.error('ticktale server failed to start', error); process.exitCode = 1; });
