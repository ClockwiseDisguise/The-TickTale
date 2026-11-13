import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { labDir } from '../deps.mjs';
import { startRuntime } from './runtime.mjs';
import { startWeb } from './web.mjs';

const { values } = parseArgs({ options: { port: { type: 'string', default: '5183' }, help: { type: 'boolean' } }, strict: true });
if (values.help) {
  console.log('启动：node room-lab/run.mjs [--port 5183]\n后端验证：node room-lab/run.mjs test\n浏览器验证：node room-lab/run.mjs browser-test');
} else {
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port 必须是 1024–65535 的整数');
  let lab, web, closing, startup, shutdownRequested = false;
  const close = () => {
    shutdownRequested = true;
    return closing ??= (async () => {
      // A signal may arrive while PGlite/Vite is still initializing. Wait for
      // ownership transfer before disposing the resources that arrive later.
      await startup?.catch(() => {});
      try { await web?.close(); } finally { await lab?.close(); }
    })();
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    console.log('\n正在关闭联调服务…');
    void close().catch(error => { console.error(error.message); process.exitCode = 1; });
  });
  try {
    console.log('正在启动独立数据库并准备真实测试账号…');
    startup = (async () => {
      lab = await startRuntime();
      if (shutdownRequested) return;
      web = await startWeb(lab, { port });
      if (shutdownRequested) return;
      await writeFile(path.join(labDir, '.runtime/latest.json'), JSON.stringify({ url: web.url, runDir: lab.runDir }, null, 2));
      console.log(`\n房间联调：${web.url}\n数据目录：${lab.runDir}\n初始 5 名玩家已入座。在原房间增加座位即可自动创建新玩家。\n按 Ctrl+C 关闭；下次启动使用全新数据库。`);
    })();
    await startup;
  } catch (error) {
    console.error(`启动失败：${error.message}`); process.exitCode = 1; await close();
  }
}
