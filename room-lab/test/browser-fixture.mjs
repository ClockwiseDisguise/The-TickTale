import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { chromium } from 'playwright-core';
import { startRuntime } from '../src/runtime.mjs';
import { startWeb } from '../src/web.mjs';

export async function openLabBrowser(t) {
  const lab = await startRuntime();
  let web, context;
  t.after(async () => { await context?.close(); await web?.close(); await lab.close(); });
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  web = await startWeb(lab, { port });
  const executablePath = process.env.LAB_BROWSER_EXECUTABLE ?? [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync);
  assert.ok(executablePath, '请安装 Chrome / Edge，或设置 LAB_BROWSER_EXECUTABLE 指向浏览器可执行文件');
  context = await chromium.launchPersistentContext(path.join(lab.runDir, 'browser'), {
    executablePath, headless: true, viewport: { width: 1600, height: 1000 },
    env: { ...process.env, TEMP: lab.runDir, TMP: lab.runDir }, args: ['--no-proxy-server'],
  });
  return { lab, web, context };
}
