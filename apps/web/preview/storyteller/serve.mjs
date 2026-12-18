// Run from the repository root with node --import ./apps/server/node_modules/tsx/dist/loader.mjs apps/web/preview/storyteller/serve.mjs
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { openRehearsal } from '../../../server/preview/storyteller.ts';

const rooms = new Map();
const port = 5186;
const origin = 'http://127.0.0.1:' + port;
async function handle(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') {
      res.writeHead(403).end();
      return;
    }
    let body = '';
    for await (const chunk of req.setEncoding('utf8')) {
      body += chunk;
      if (body.length > 100_000) throw new Error('请求内容过长');
    }
    const input = JSON.parse(body);
    if (req.url === '/start') {
      const room = await openRehearsal(input.start);
      rooms.set(room.initial.id, { room, last: Date.now() });
      res.end(JSON.stringify({ state: room.initial }));
      return;
    }
    const entry = rooms.get(req.url.slice(1));
    if (!entry) throw new Error('本次演练已过期，请刷新重新开始。');
    entry.last = Date.now();
    res.end(JSON.stringify(await entry.room.operate(input)));
  } catch (error) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: { message: error.message } }));
  }
}

const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  cacheDir: 'node_modules/.vite-storyteller',
  server: { host: '127.0.0.1', port, strictPort: true, cors: false },
  plugins: [{
    name: 'storyteller-rehearsal',
    configResolved(config) { config.server.proxy = undefined; },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'local-rehearsal', content: 'true' }, injectTo: 'head' }];
    },
    configureServer(server) {
      server.middlewares.use('/api/rehearsal', handle);
      server.middlewares.use('/api/bubble-themes', (_req, res) => res.end('{"themes":[]}'));
      server.middlewares.use('/api/card-backs', (_req, res) => res.end('{"cardBacks":[]}'));
      server.middlewares.use('/api', (_req, res) => res.writeHead(404).end());
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/') req.url = '/storyteller-preview.html';
        next();
      });
      const cleanup = setInterval(() => {
        for (const [id, { room, last }] of rooms) {
          if (Date.now() - last < 10 * 60_000) continue;
          rooms.delete(id);
          void room.dispose();
        }
      }, 60_000);
      server.httpServer.once('close', () => clearInterval(cleanup));
    },
  }],
});
await vite.listen();
console.log(origin + '/storyteller-preview.html');
