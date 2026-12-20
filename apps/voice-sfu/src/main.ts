import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { readFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { WebSocketServer } from 'ws';
import { createWorker } from 'mediasoup';
import { serveTable } from './table.js';
import { collectMetrics } from './metrics.js';

const port = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid port ' + name);
  return value;
};
const announcedAddress = process.env.VOICE_PUBLIC_IP ?? '127.0.0.1';
if (!isIPv4(announcedAddress)) throw new Error('VOICE_PUBLIC_IP must be IPv4');
const local = announcedAddress === '127.0.0.1';
const ip = local ? '127.0.0.1' : '0.0.0.0';
function file(name: string) {
  const path = process.env[name];
  if (!path) throw new Error('Missing ' + name);
  return readFileSync(path);
}
const server = local ? http() : https({
  ca: file('VOICE_CA'), cert: file('VOICE_CERT'), key: file('VOICE_KEY'),
  minVersion: 'TLSv1.2', requestCert: true, rejectUnauthorized: true,
});
const metrics = collectMetrics();
server.on('request', (req, res) => {
  if (req.method !== 'GET' || req.url !== '/status' || req.headers.origin !== undefined) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(metrics.read()));
});
const worker = await createWorker({ logLevel: 'warn' });
worker.on('died', () => process.exit(1));
const webRtcServer = await worker.createWebRtcServer({ listenInfos: [
  { protocol: 'udp', ip, announcedAddress, port: port('VOICE_UDP_PORT', 42378) },
  { protocol: 'tcp', ip, announcedAddress, port: port('VOICE_TCP_PORT', 42379) },
] });
const controls = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 65536 });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/' || req.headers.origin !== undefined || controls.clients.size >= 64) { socket.destroy(); return; }
  controls.handleUpgrade(req, socket, head, link => {
    void serveTable(link, worker, webRtcServer).catch(() => link.terminate());
  });
});
server.listen(port('VOICE_CONTROL_PORT', 42380), ip, () => console.log('Voice relay ready'));
function shutdown() {
  metrics.close();
  for (const client of controls.clients) client.terminate();
  controls.close();
  server.close();
  worker.close();
  setTimeout(() => process.exit(0), 1500).unref();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
