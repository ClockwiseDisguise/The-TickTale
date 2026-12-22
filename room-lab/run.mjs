import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const requireServer = createRequire(path.join(here, '../apps/server/package.json'));
let loader;
try { loader = pathToFileURL(requireServer.resolve('tsx/esm')).href; }
catch { console.error('缺少仓库依赖。请先在仓库根目录运行 pnpm install。'); process.exit(1); }
const mode = process.argv[2];
const args = mode === 'test' ? ['--test', path.join(here, 'test/runtime.test.mjs')]
  : mode === 'browser-test' ? ['--test', path.join(here, 'test/browser.test.mjs')]
  : mode === 'assets-test' ? ['--test', path.join(here, 'test/assets.test.mjs')]
  : mode === 'voice-test' ? ['--test', path.join(here, 'test/voice.test.mjs')]
  : mode === 'performance-test' ? ['--test', path.join(here, 'test/performance.test.mjs')]
  : [path.join(here, 'src/main.mjs'), ...process.argv.slice(2)];
const child = spawn(process.execPath, ['--import', loader, ...args], {
  cwd: path.join(here, '..'), stdio: 'inherit', windowsHide: true,
  env: { ...process.env, TSX_DISABLE_CACHE: '1' },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
// Console Ctrl+C reaches both processes on Windows; keep the parent alive while
// the child closes PGlite. On POSIX explicitly forward termination.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  if (process.platform !== 'win32') child.kill(signal);
});
