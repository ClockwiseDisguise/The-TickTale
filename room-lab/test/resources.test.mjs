import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openLabBrowser } from './browser-fixture.mjs';

// Keep diagnostic counters on the lab page only, without retaining detached elements.
function observeResources() {
  const intervals = new Set();
  const { setInterval, clearInterval } = window;
  window.setInterval = (...args) => {
    const id = setInterval(...args);
    intervals.add(id);
    return id;
  };
  window.clearInterval = id => { intervals.delete(id); clearInterval(id); };
  let sockets = 0, icons = 0, contexts = 0, created = 0;
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args);
      if (new URL(this.url).pathname === '/ws') {
        sockets++;
        this.addEventListener('close', () => sockets--, { once: true });
      }
    }
  };
  window.IntersectionObserver = class extends IntersectionObserver {
    targets = new WeakSet();
    count = 0;
    observe(node) {
      if (node.classList.contains('role-icon') && !this.targets.has(node)) {
        this.targets.add(node);
        this.count++;
        icons++;
      }
      super.observe(node);
    }
    unobserve(node) {
      if (this.targets.delete(node)) { this.count--; icons--; }
      super.unobserve(node);
    }
    disconnect() {
      icons -= this.count;
      this.count = 0;
      this.targets = new WeakSet();
      super.disconnect();
    }
  };
  const seen = new WeakSet();
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = getContext.call(this, type, ...args);
    if (type === 'webgl2' && context && !seen.has(context)) {
      seen.add(context);
      contexts++;
      created++;
      this.addEventListener('webglcontextlost', () => contexts--, { once: true });
    }
    return context;
  };
  window.labResources = () => ({ intervals: intervals.size, sockets, icons, contexts, created });
}

test('switching room, wiki, workshop and 3D lobby releases page resources', { timeout: 120_000 }, async t => {
  const { lab, web, context } = await openLabBrowser(t);
  const page = await context.newPage();
  await page.addInitScript(observeResources);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const go = hash => page.evaluate(value => { location.hash = value; }, hash);
  const url = `http://${lab.host.profile.id}.${new URL(web.url).host}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const seats = page.getByLabel('座位人数', { exact: true });
  await seats.waitFor();
  const room = new URL(page.url()).hash;
  const lobbyMetrics = async round => {
    await go('lobby-2d');
    await page.locator('.clock-lobby__content').waitFor();
    await page.waitForFunction(() => {
      const { sockets, contexts, icons } = window.labResources();
      return sockets === 0 && contexts === 0 && icons === 0;
    });
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const { JSHeapUsedSize, Nodes, JSEventListeners } = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    const counters = await page.evaluate(() => window.labResources());
    t.diagnostic(`return ${round}: ${(JSHeapUsedSize / 1024 ** 2).toFixed(1)} MiB, ${Nodes} nodes, ${JSEventListeners} listeners, ${JSON.stringify(counters)}`);
    return counters;
  };
  const baseline = await lobbyMetrics(0);
  for (let round = 1; round <= 5; round++) {
    await go(room);
    await seats.waitFor();
    await page.waitForFunction(() => window.labResources().sockets === 1);
    await go('wiki');
    await page.locator('.wiki-role img').first().waitFor();
    await page.waitForFunction(() => window.labResources().icons > 0);
    await go('scripts');
    await page.getByRole('button', { name: '新建剧本', exact: true }).first().click();
    await page.locator('.script-role-option img').first().waitFor();
    await go('lobby-3d');
    await page.locator('.lobby3d-page').waitFor();
    await page.locator('.lobby3d-loading').waitFor({ state: 'detached' });
    const counters = await lobbyMetrics(round);
    assert.equal(counters.intervals, baseline.intervals, 'intervals should return to the lobby baseline');
    assert.equal(await page.locator('.lobby3d-stage canvas').count(), 0);
  }
  assert.deepEqual(errors, []);
  await page.close();

  // A failed module import is cached by the document, so isolate it from the five normal visits.
  const offline = await context.newPage();
  let blocked = false;
  await offline.route('**/lobby3d/scene.ts*', route => {
    blocked = true;
    return route.abort('failed');
  });
  await offline.goto(url, { waitUntil: 'domcontentloaded' });
  await offline.getByLabel('座位人数', { exact: true }).waitFor();
  assert.equal(blocked, false, 'the room must not request the 3D renderer');
  const supported = await offline.evaluate(() => typeof WebGL2RenderingContext !== 'undefined');
  await offline.evaluate(() => { location.hash = 'lobby-3d'; });
  await offline.locator('.lobby3d-page.is-fallback').waitFor();
  assert.equal(blocked, supported);
  await offline.getByRole('navigation', { name: '星空大厅入口' }).getByRole('button', { name: '剧本工坊' }).click();
  await offline.getByRole('dialog', { name: '剧本工坊' }).waitFor();
  t.diagnostic(blocked ? 'renderer download blocked, list navigation usable' : 'no WebGL 2, renderer skipped');
  await offline.close();
});
