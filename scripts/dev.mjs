import { fork, spawn } from 'node:child_process';
import { existsSync, readdirSync, watch } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverDir = path.join(root, 'apps/server');
const webDir = path.join(root, 'apps/web');
const packages = path.join(root, 'packages');
const sources = [
  path.join(serverDir, 'src'),
  ...readdirSync(packages, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(packages, entry.name, 'src'))
    .filter(existsSync),
  path.join(packages, 'persistence/migrations'),
];

let stopping = false;
let restarting = false;
let timer;
let backend;
let web;
let relay;
const watchers = [];

function stop(code = 0) {
  if (code) process.exitCode = code;
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  if (backend?.connected) backend.disconnect();
  if (relay?.exitCode === null && !relay.signalCode) relay.kill();
  if (web?.exitCode === null && !web.signalCode) web.kill();
  if (process.connected) process.disconnect();
}

function fail(error) {
  console.error(error.message);
  stop(1);
}

function startServer() {
  // Fork the actual server so closing IPC asks it to flush PGlite even on
  // Windows, where child.kill('SIGTERM') terminates Node immediately.
  backend = fork('src/main.ts', ['--dev-ipc'], {
    cwd: serverDir, execArgv: ['--import', 'tsx'], windowsHide: true,
  });
  backend.once('error', fail);
  backend.once('exit', (code, signal) => {
    backend = undefined;
    if (stopping || signal || code !== 0) {
      stop(code ?? (signal === 'SIGINT' ? 0 : 1));
      return;
    }
    if (!restarting) return stop();
    restarting = false;
    startServer();
  });
}

function scheduleRestart() {
  if (stopping || restarting) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    restarting = true;
    if (backend.connected) backend.disconnect();
  }, 150);
}

process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
process.on('message', message => { if (message === 'shutdown') stop(); });
process.on('disconnect', () => stop());

for (const source of sources) {
  watchers.push(watch(source, { recursive: true }, (event, file) => {
    console.log(`[dev] fs event: ${event} ${file ?? ''}`);
    scheduleRestart();
  }).on('error', fail));
}
if (process.argv.includes('--voice')) {
  // Local demo only. Never bind the relay to the public network or dial a production relay.
  process.env.TICKTALE_VOICE_URL = 'ws://127.0.0.1:42380';
  delete process.env.TICKTALE_VOICE_ROOMS_FILE;
  relay = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: path.join(root, 'apps/voice-sfu'), stdio: 'inherit', windowsHide: true,
    env: { ...process.env, VOICE_PUBLIC_IP: '127.0.0.1', VOICE_CONTROL_PORT: '42380', VOICE_UDP_PORT: '42378', VOICE_TCP_PORT: '42379' },
  });
  relay.once('error', fail);
  relay.once('exit', code => {
    if (!stopping) {
      console.error('本地语音已停止。请检查端口，并确认已运行 pnpm --filter @ticktale/voice-sfu worker:install');
      stop(code || 1);
    }
  });
}
if (!process.argv.includes('--server-only')) {
  const webRequire = createRequire(path.join(webDir, 'package.json'));
  const vite = path.join(path.dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js');
  web = spawn(process.execPath, [vite, '--host', '127.0.0.1'], {
    cwd: webDir, stdio: 'inherit', windowsHide: true,
  });
  web.once('error', fail);
  web.once('exit', code => { if (!stopping) stop(code ?? 0); });
}
startServer();
