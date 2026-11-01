import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverRequire = createRequire(path.join(root, 'apps/server/package.json'));
const webRequire = createRequire(path.join(root, 'apps/web/package.json'));
const children = [
  spawn(process.execPath, [serverRequire.resolve('tsx/cli'), 'watch', 'src/live-main.ts'], { cwd: path.join(root, 'apps/server'), stdio: 'inherit', windowsHide: true }),
  spawn(process.execPath, [path.join(path.dirname(webRequire.resolve('vite/package.json')), 'bin/vite.js'), '--host', '127.0.0.1'], { cwd: path.join(root, 'apps/web'), stdio: 'inherit', windowsHide: true }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
for (const child of children) {
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', code => stop(code ?? 0));
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
console.log('联机 demo：http://127.0.0.1:5173/#demo（后端 8787）');
