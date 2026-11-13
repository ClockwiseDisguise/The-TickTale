import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startRuntime } from '../src/runtime.mjs';
import { startWeb } from '../src/web.mjs';

test('original room UI, host-only sessions, seat creation and persistent identity switching', { timeout: 180_000 }, async t => {
  const lab = await startRuntime();
  let web, context;
  t.after(async () => { await context?.close(); await web?.close(); await lab.close(); });
  web = await startWeb(lab, { port: 0 });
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
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(web.url, { waitUntil: 'domcontentloaded' });
    await page.locator('iframe').nth(5).waitFor({ state: 'attached', timeout: 40_000 });
    const host = page.frameLocator(`iframe[data-actor-id="${lab.host.profile.id}"]`);
    await host.getByLabel('座位人数', { exact: true }).waitFor({ timeout: 40_000 });
    await page.screenshot({ path: path.join(lab.runDir, 'desktop.png'), fullPage: true });
    const players = [...lab.actors.values()].filter(actor => actor !== lab.host);
    const firstId = players[0].profile.id;
    const firstFrame = page.frames().find(frame => frame.url().includes(`${firstId}.`));
    assert.ok(firstFrame);
    const identity = await firstFrame.evaluate(async () => {
      const response = await fetch('/api/auth/me');
      return { status: response.status, profile: await response.json() };
    });
    assert.equal(identity.status, 200);
    assert.equal(identity.profile.id, firstId);
    const cookies = (await context.cookies()).filter(cookie => cookie.name === lab.config.cookieName);
    assert.equal(new Set(cookies.map(cookie => cookie.domain)).size, 7);
    assert.ok(cookies.every(cookie => cookie.httpOnly && cookie.sameSite === 'Strict' && !cookie.domain.startsWith('.')));
    assert.equal(new Set(cookies.map(cookie => cookie.value)).size, 6, 'shell and storyteller share the same grant; players have separate grants');

    await host.getByLabel('座位人数', { exact: true }).fill('7');
    await host.getByRole('button', { name: '确认座位人数', exact: true }).click();
    await page.locator('.lab-occupancy').getByText('7 / 7 已入座', { exact: true }).waitFor({ timeout: 20_000 });
    assert.equal(lab.actors.size, 8);
    await page.locator(`.lab-actors button[data-actor-id="${firstId}"]`).click();
    await page.frameLocator(`iframe[data-actor-id="${firstId}"]`).getByText('角色尚未分发', { exact: true }).waitFor();
    assert.equal(await page.locator('iframe:not([hidden])').getAttribute('data-actor-id'), firstId);
    assert.equal(await page.frameLocator(`iframe[data-actor-id="${firstId}"]`).getByLabel('座位人数', { exact: true }).count(), 0);

    await page.locator(`.lab-actors button[data-actor-id="${lab.host.profile.id}"]`).click();
    await host.getByLabel('座位人数', { exact: true }).fill('8');
    await page.locator(`.lab-actors button[data-actor-id="${firstId}"]`).click();
    await page.locator(`.lab-actors button[data-actor-id="${lab.host.profile.id}"]`).click();
    assert.equal(await host.getByLabel('座位人数', { exact: true }).inputValue(), '8', 'switching preserves unsubmitted original UI state');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.frameLocator(`iframe[data-actor-id="${lab.host.profile.id}"]`).getByLabel('座位人数', { exact: true }).waitFor({ timeout: 20_000 });
    assert.equal(lab.actors.size, 8, 'refresh does not create more accounts');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelector('iframe:not([hidden])').getBoundingClientRect().width <= 390);
    await page.screenshot({ path: path.join(lab.runDir, 'mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    console.log(`浏览器截图：${lab.runDir}`);
  } catch (error) {
    await page.screenshot({ path: path.join(lab.runDir, 'failure.png'), fullPage: true }).catch(() => {});
    console.error('Browser errors:', errors);
    console.error('Visible text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 1800));
    console.error(`诊断目录：${lab.runDir}`);
    throw error;
  }
});
