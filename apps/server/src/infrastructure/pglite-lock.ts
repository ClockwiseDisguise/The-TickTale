import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** PGlite 实例不共享宿主进程号。打开数据文件前先独占本机的同名 IPC 地址。 */
export async function lockPgliteDirectory(dataDir: string) {
  await mkdir(dataDir, { recursive: true });
  const dir = await realpath(dataDir);
  const hash = createHash('sha256').update(process.platform === 'win32' ? dir.toLowerCase() : dir).digest('hex');
  const name = 'ticktale-' + hash.slice(0, 32);
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\' + name
    : process.platform === 'linux' ? '\0' + name : join(tmpdir(), name + '.sock');
  const lock = createServer(socket => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    lock.once('error', error => {
      reject((error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? new Error('PGlite 数据目录已被占用，请先关闭正在使用该目录的服务端或账号命令。')
        : error);
    });
    lock.listen(address, resolve);
  });
  lock.unref();
  return () => lock.close();
}
