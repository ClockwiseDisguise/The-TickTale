import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverRequire = createRequire(path.join(root, 'apps/server/package.json'));
const webRequire = createRequire(path.join(root, 'apps/web/package.json'));
const children = [
  spawn(process.execPath, [serverRequire.resolve('tsx/cli'), 'watch', 'src/main.ts'], { cwd: path.join(root, 'apps/server'), stdio: 'inherit', windowsHide: true }),
  spawn(process.execPath, [path.join(path.dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js'), '--host', '127.0.0.1'], { cwd: path.join(root, 'apps/web'), stdio: 'inherit', windowsHide: true }),
];
let stopping;
async function terminateTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    // tsx watch owns a second Node process: terminate the owned tree, not only the watcher.
    await new Promise(resolve => {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      killer.once('error', resolve); killer.once('exit', resolve);
    });
  } else {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      const timeout = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
  }
}
function stop(code = 0) {
  if (stopping) return stopping;
  process.exitCode = code;
  stopping = Promise.allSettled(children.map(terminateTree)).then(() => { if (process.connected) process.disconnect(); });
  return stopping;
}
for (const child of children) {
  child.on('error', error => { console.error(error.message); void stop(1); });
  child.on('exit', code => { void stop(code ?? 0); });
}
process.on('SIGINT', () => { void stop(); });
process.on('SIGTERM', () => { void stop(); });
process.on('message', message => { if (message === 'shutdown') void stop(); });
console.log('Ticktale: http://127.0.0.1:5173 (backend 8787)');
