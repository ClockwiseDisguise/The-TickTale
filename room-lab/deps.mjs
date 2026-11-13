import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export const labDir = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.dirname(labDir);
export const webDir = path.join(rootDir, 'apps/web');
export const serverRequire = createRequire(path.join(rootDir, 'apps/server/package.json'));
export const webRequire = createRequire(path.join(webDir, 'package.json'));
export const importWeb = name => import(pathToFileURL(webRequire.resolve(name)).href);
