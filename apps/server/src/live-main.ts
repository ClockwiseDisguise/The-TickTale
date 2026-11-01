import { createLiveServer } from './live-server.js';

const port = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be between 1 and 65535');
const server = createLiveServer({ secureCookies: process.env.SECURE_COOKIES === 'true' });
server.listen(port, process.env.HOST ?? '127.0.0.1', () => { console.log(`TickTale demo listening on http://${process.env.HOST ?? '127.0.0.1'}:${port}`); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { server.closeAllConnections(); server.close(); });
