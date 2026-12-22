import path from 'node:path';
import { importWeb, labDir, rootDir, webDir } from '../deps.mjs';
import { sessionCookie } from '../../apps/server/src/interfaces/http/cookies.ts';

const fsUrl = file => `/@fs/${file.replaceAll('\\', '/')}`;
const document = (body, script) => `<!doctype html><html lang="zh-CN"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="same-origin"><link rel="icon" href="/compact/icon.webp">
<title>房间联调 · The TickTale</title></head><body>${body}<script type="module" src="${script}"></script></body></html>`;

export async function startWeb(lab, { port = 5183 } = {}) {
  const { createServer } = await importWeb('vite');
  const shellScript = fsUrl(path.join(labDir, 'browser/shell.ts'));
  const actorScript = fsUrl(path.join(labDir, 'browser/actor.ts'));
  const vite = await createServer({
    configFile: false, envFile: false, root: webDir,
    publicDir: path.join(rootDir, 'public'), cacheDir: path.join(lab.runDir, 'vite-cache'),
    // Every seat has a separate origin. Bundle the shared rule and role graphs
    // before opening the frames to avoid thousands of simultaneous module fetches.
    optimizeDeps: { include: [
      '@ticktale/core', '@ticktale/protocol', '@ticktale/protocol/voice',
      '@ticktale/characters', '@ticktale/characters/reference', '@ticktale/characters/journal-text',
    ] },
    clearScreen: false, logLevel: 'warn',
    server: {
      host: '127.0.0.1', port, strictPort: true,
      allowedHosts: [lab.baseHost, `.${lab.baseHost}`],
      fs: { allow: [rootDir], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/.runtime/**'] },
      proxy: { '/api': { target: lab.backendUrl }, '/ws': { target: lab.backendUrl.replace('http:', 'ws:'), ws: true } },
    },
    plugins: [{
      name: 'isolated-room-lab',
      configureServer(server) {
        // Runs before proxy/static middleware. Never serve the app on a generic
        // localhost origin that might share normal development cookies.
        server.middlewares.use((req, res, next) => {
          const hostname = (req.headers.host ?? '').split(':')[0];
          const actorId = hostname.endsWith(`.${lab.baseHost}`) ? hostname.slice(0, -lab.baseHost.length - 1) : undefined;
          const actor = hostname === lab.baseHost ? lab.host : lab.actors.get(actorId);
          if (!actor) { res.writeHead(403); res.end('请使用启动终端输出的独立联调地址。'); return; }
          // Bootstrap grants may only be reached by local navigation/same-site frames.
          if (req.headers['sec-fetch-site'] === 'cross-site') { res.writeHead(403); res.end('Cross-site lab access denied'); return; }
          const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
          if (pathname !== '/' && pathname !== '/index.html') return next();
          if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
          res.setHeader('Set-Cookie', sessionCookie(lab.config.cookieName, actor.grant.token, actor.grant.expiresAt, false));
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Referrer-Policy', 'same-origin');
          // No Domain attribute: each account keeps its own host-only cookie.
          const html = hostname === lab.baseHost
            ? document(`<div id="lab" data-room-id="${lab.roomId}" data-host-id="${lab.host.profile.id}"></div>`, shellScript)
            : document('<div id="root"><p style="padding:32px;font-family:system-ui">正在验证身份并进入房间…</p></div>', actorScript);
          void server.transformIndexHtml('/', html).then(result => {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(result);
          }).catch(error => { res.writeHead(500); res.end(error.message); });
        });
      },
    }],
  });
  try { await vite.listen(); }
  catch (error) { await vite.close(); throw error; }
  const actualPort = vite.httpServer.address().port;
  return { url: `http://${lab.baseHost}:${actualPort}`, port: actualPort, close: () => vite.close() };
}
