import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { openLabBrowser } from './browser-fixture.mjs';

test('手机请求电脑版网页时，980px 视口仍能使用房间底栏，平板和电脑保留原布局', { timeout: 90_000 }, async t => {
  const { lab, web, context } = await openLabBrowser(t);
  const page = await context.newPage();
  const device = await context.newCDPSession(page);
  // 保留桌面 UA，独立模拟屏幕尺寸和浏览器分配的布局视口。
  const resize = (screenWidth, screenHeight, width, height) => device.send('Emulation.setDeviceMetricsOverride', {
    mobile: true, deviceScaleFactor: 2, screenWidth, screenHeight, width, height,
  });
  await device.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await resize(390, 844, 980, 1784);
  let starts = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/guest-storyteller') starts++;
  });
  await page.goto(web.url + '/storyteller/');
  async function room() {
    await page.waitForFunction(() => document.querySelector('.game-columns')
      || document.querySelector('iframe')?.contentDocument?.querySelector('.game-columns'));
    for (const frame of page.frames()) if (await frame.locator('.game-columns').count()) return frame;
    assert.fail('没有找到对局工作区');
  }
  const guest = await room();
  assert.equal(await guest.locator('.mobile-room-nav').isVisible(), true);
  assert.equal(await guest.locator('.game-box:visible').count(), 1);
  await guest.getByRole('button', { name: '选择剧本', exact: true }).click();
  await guest.getByRole('button', { name: '选用暗流涌动', exact: true }).click();
  await guest.getByRole('button', { name: '圆桌', exact: true }).click();
  await guest.getByRole('tab', { name: '剧本', exact: true }).click();
  const role = guest.locator('.script-role').first();
  await role.waitFor();
  assert.equal(await role.locator('.script-role__identity small').isVisible(), false, '手机剧本不重复显示阵营');
  assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth), 390, '剧本适应屏幕，没有横向溢出');
  await resize(844, 390, 980, 420);
  await guest.waitForFunction(() => innerWidth > innerHeight && innerWidth <= 900);
  assert.equal(await guest.getByRole('tab', { name: '剧本', selected: true }).isVisible(), true);
  assert.equal(starts, 1, '旋转和适配不能重复创建游客局');

  const host = `http://${lab.host.profile.id}.${new URL(web.url).host}/`;
  await resize(390, 844, 980, 1784);
  await page.goto(host);
  const loggedIn = await room();
  assert.equal(await loggedIn.locator('.mobile-room-nav').isVisible(), true);
  await loggedIn.getByRole('button', { name: /个人菜单/ }).click();
  await loggedIn.getByRole('button', { name: '个人主页' }).click();
  await page.waitForURL('**/#profile', { timeout: 5000 });
  await page.evaluate(() => history.back());
  await page.waitForURL('**/#room/*', { timeout: 5000 });
  await loggedIn.locator('.mobile-room-nav').waitFor();
  await page.evaluate(() => { location.hash = 'single-player/live-storytelling'; });
  await loggedIn.locator('.single-player-stage .mobile-room-nav').waitFor({ timeout: 8000 });
  await page.waitForURL('**/#single-player/live-storytelling/*', { timeout: 5000 });

  await resize(768, 1024, 768, 940);
  await page.goto(host);
  const tablet = await room();
  assert.equal(await tablet.locator('.mobile-room-nav').isVisible(), true);
  assert.equal(await tablet.evaluate(() => innerWidth), 768, '平板竖屏保留可用宽度');
  await resize(1024, 1366, 1024, 1200);
  await page.goto(host);
  assert.equal(await (await room()).locator('.game-box:visible').count(), 2, '触屏平板仍可双栏');
  await device.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await resize(1920, 1080, 980, 950);
  await page.goto(host);
  assert.equal(await (await room()).locator('.game-box:visible').count(), 2, '同宽电脑窗口仍可双栏');
});

test('original room UI, host-only sessions, seat creation and persistent identity switching', { timeout: 180_000 }, async t => {
  const { lab, web, context } = await openLabBrowser(t);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.text().startsWith('TickTale interface error')) errors.push(message.text().split('\n')[0]);
  });
  const failedScripts = new Set();
  let sourceRoleRequests = 0;
  page.on('request', request => {
    if (request.resourceType() === 'script' && request.url().includes('/packages/characters/src/')) sourceRoleRequests++;
  });
  page.on('requestfailed', request => {
    if (request.resourceType() === 'script') failedScripts.add(`${request.failure()?.errorText} ${new URL(request.url()).pathname}`);
  });
  page.on('response', response => {
    if (response.request().resourceType() === 'script' && response.status() >= 400) {
      console.error('Module load failed', response.status(), new URL(response.url()).pathname);
    }
  });
  try {
    await page.goto(web.url, { waitUntil: 'domcontentloaded' });
    await page.locator('iframe').nth(5).waitFor({ state: 'attached', timeout: 40_000 });
    const host = page.frameLocator(`iframe[data-actor-id="${lab.host.profile.id}"]`);
    await host.getByLabel('座位人数', { exact: true }).or(host.getByText('钟楼暂时失去了连接')).waitFor({ timeout: 40_000 });
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(lab.runDir, 'desktop.png'), fullPage: true, animations: 'disabled' });
    t.diagnostic(`initial per-file character requests across the frames: ${sourceRoleRequests}`);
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
    await host.getByRole('button', { name: /暗流涌动/ }).click();
    await host.getByRole('button', { name: /暗流涌动/, pressed: true }).waitFor();
    await host.getByRole('navigation', { name: '房间主导航' }).getByRole('button', { name: '圆桌' }).click();
    const firstSeat = host.getByRole('button', { name: /^1号，玩家/ });
    await firstSeat.click();
    const washerwoman = host.getByRole('button', { name: /^洗衣妇：/ });
    await washerwoman.waitFor();
    assert.equal(await host.getByRole('tab', { name: '房间管理' }).isDisabled(), true);
    await host.getByRole('button', { name: '取消', exact: true }).click();
    await firstSeat.waitFor();
    assert.doesNotMatch(await firstSeat.getAttribute('aria-label'), /洗衣妇/);
    // A pick now updates the local preparation draft immediately. Cancelling an
    // edit must preserve that draft without publishing it to the room.
    await firstSeat.click();
    await washerwoman.click();
    await host.getByRole('button', { name: /^1号，玩家.*洗衣妇/ }).waitFor();
    await firstSeat.click();
    await host.getByRole('button', { name: '取消', exact: true }).click();
    await host.getByRole('button', { name: /^1号，玩家.*洗衣妇/ }).waitFor();
    await firstSeat.click();
    await host.getByRole('button', { name: /^图书管理员：/ }).click();
    await host.getByRole('button', { name: /^1号，玩家.*图书管理员/ }).waitFor();
    const roleDraftSnapshot = await lab.host.client.request('session.get', { roomId: lab.roomId });
    assert.deepEqual(roleDraftSnapshot.configuration.rolePresets, [], 'draft stays local until deal');
    const menu = host.locator('.lab-room-controls-toggle');
    assert.equal(await host.getByRole('button', { name: '打开侧边控制栏', exact: true }).count(), 1, 'mobile has a sidebar toggle');
    const touchTarget = await menu.boundingBox();
    assert.ok(touchTarget && touchTarget.width >= 40 && touchTarget.height >= 40, 'sidebar toggle remains tappable');
    const hostFrame = page.frames().find(frame => frame.url().includes(`${lab.host.profile.id}.`));
    assert.equal(await hostFrame.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'the embedded room fits the viewport');
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true, 'the shell fits the viewport');
    await menu.click();
    await page.getByRole('dialog', { name: '联调身份' }).waitFor();
    await host.locator('.lab-room-controls-toggle[aria-expanded="true"]').waitFor();
    assert.equal(await menu.getAttribute('aria-expanded'), 'true');
    await page.screenshot({ path: path.join(lab.runDir, 'mobile-sidebar.png'), fullPage: true, animations: 'disabled' });
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.locator('.lab-actors button').last().evaluate(element => element === document.activeElement), true, 'keyboard focus stays inside the drawer');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await host.locator('.lab-room-controls-toggle:focus').waitFor();
    assert.equal(await menu.getAttribute('aria-expanded'), 'false');
    assert.equal(await menu.evaluate(element => element === document.activeElement), true, 'closing restores focus to the toggle');
    await menu.click();
    await page.locator(`.lab-actors button[data-actor-id="${firstId}"]`).click();
    await page.getByRole('dialog', { name: '联调身份' }).waitFor({ state: 'hidden' });
    assert.equal(await page.locator('iframe:not([hidden])').getAttribute('data-actor-id'), firstId);
    await page.frameLocator(`iframe[data-actor-id="${firstId}"]`).getByRole('button', { name: '打开侧边控制栏', exact: true }).click();
    await page.locator(`.lab-actors button[data-actor-id="${lab.host.profile.id}"]`).click();
    await page.screenshot({ path: path.join(lab.runDir, 'mobile.png'), fullPage: true, animations: 'disabled' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await menu.click();
    await page.locator('.lab-backdrop').click({ position: { x: 350, y: 100 } });
    await host.locator('.lab-room-controls-toggle[aria-expanded="false"]').waitFor();
    assert.equal(await menu.getAttribute('aria-expanded'), 'false', 'the backdrop closes the drawer');
    for (const viewport of [{ width: 320, height: 667 }, { width: 760, height: 900 }, { width: 761, height: 700 }, { width: 900, height: 700 }, { width: 901, height: 700 }, { width: 844, height: 390 }, { width: 2560, height: 1440 }]) {
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true, `shell fits ${viewport.width}x${viewport.height}`);
      assert.equal(await hostFrame.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true, `room fits ${viewport.width}x${viewport.height}`);
    }
    await players[0].client.request('room.stand', { roomId: lab.roomId });
    await host.getByRole('tab', { name: '房间管理' }).click();
    await host.getByRole('button', { name: `安排${players[0].profile.displayName}入座` }).click();
    const freeSeat = host.getByRole('button', { name: /^1号，空座位/ });
    await freeSeat.waitFor();
    const assignedSeat = async () => {
      const snapshot = await lab.host.client.request('session.get', { roomId: lab.roomId });
      return snapshot.room.members.find(member => member.accountId === firstId).seat;
    };
    assert.equal(await assignedSeat(), null, 'opening the picker leaves the real member unseated');
    await freeSeat.click();
    await host.getByRole('button', { name: `将${players[0].profile.displayName}移出座位` }).waitFor();
    assert.equal(await assignedSeat(), 1, 'submitting assigns the real member');
    const production = await context.newPage();
    production.on('pageerror', error => errors.push(error.message));
    await production.goto(`http://${lab.host.profile.id}.${new URL(web.url).host}`, { waitUntil: 'domcontentloaded' });
    await production.getByLabel('座位人数', { exact: true }).waitFor();
    await production.evaluate(() => { location.hash = 'single-player/manual'; });
    await production.locator('.single-player-controls').waitFor();
    await production.locator('.single-player-stage .seat-ring').waitFor();
    assert.equal(await production.locator('.single-player-controls').evaluate(element => element.getBoundingClientRect().left), 0, 'production controls sit flush left');
    await production.screenshot({ path: path.join(lab.runDir, 'production-desktop.png'), fullPage: true, animations: 'disabled' });
    await production.setViewportSize({ width: 390, height: 844 });
    const productionMenu = production.locator('.single-player-controls-toggle');
    await productionMenu.click();
    await production.getByRole('dialog', { name: '单人模拟控制' }).waitFor();
    await production.screenshot({ path: path.join(lab.runDir, 'production-mobile-sidebar.png'), fullPage: true, animations: 'disabled' });
    await production.locator('.single-player-actor').nth(1).click();
    assert.equal(await productionMenu.getAttribute('aria-expanded'), 'false', 'production identity switching closes the drawer');
    await productionMenu.click();
    await production.locator('.single-player-actor').first().click();
    await production.screenshot({ path: path.join(lab.runDir, 'production-mobile.png'), fullPage: true, animations: 'disabled' });
    for (const viewport of [{ width: 320, height: 667 }, { width: 568, height: 320 }, { width: 900, height: 700 }, { width: 901, height: 700 }, { width: 1600, height: 1000 }, { width: 2560, height: 1440 }]) {
      await production.setViewportSize(viewport);
      assert.equal(await production.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true, `production fits ${viewport.width}x${viewport.height}`);
      assert.equal(await production.locator('.single-player-identity-panel:not([hidden]) .game-box--dynamic').evaluate(element => element.getBoundingClientRect().bottom <= innerHeight), true, 'production operations remain within the viewport');
    }
    assert.deepEqual([...failedScripts].filter(error => error.includes('ERR_INSUFFICIENT_RESOURCES')), []);
    assert.deepEqual(errors, []);
    console.log(`浏览器截图：${lab.runDir}`);
  } catch (error) {
    await page.screenshot({ path: path.join(lab.runDir, 'failure.png'), fullPage: true }).catch(() => {});
    console.error('Browser errors:', errors.slice(0, 2), 'Failed modules:', [...failedScripts].slice(0, 5));
    console.error('Visible text:', (await page.locator('body').innerText().catch(() => '')).slice(0, 1800));
    console.error(`诊断目录：${lab.runDir}`);
    throw error;
  }
});
