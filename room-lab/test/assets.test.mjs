import assert from 'node:assert/strict';
import { test } from 'node:test';
import roles from '../../packages/content/knowledge/roles-index.json' with { type: 'json' };
import { openLabBrowser } from './browser-fixture.mjs';

test('guest text and headings render the role catalogue after a transient font failure', { timeout: 90_000 }, async t => {
  const { web, context } = await openLabBrowser(t);
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  let failed;
  await page.route('**/fonts/*.woff2*', route => {
    failed = route.request().url();
    return route.fulfill({ status: 503 });
  }, { times: 1 });
  await page.goto(web.url + '/storyteller/');
  await page.locator('.single-player-app').waitFor();

  // document.fonts.check also succeeds for missing glyphs rendered by system fonts.
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const copy = roles.map(role => role.name + role.text).join('');
  const text = [...new Set(copy.match(/\p{Script=Han}/gu))].join('');
  for (const weight of [300, 400, 500, 900]) {
    await page.evaluate(async ({ weight, text }) => {
      const sample = document.createElement('div');
      sample.id = 'sample-' + weight;
      sample.style.fontFamily = weight === 900 ? 'var(--font-display)' : 'var(--font-body)';
      sample.style.fontWeight = String(weight);
      sample.textContent = text;
      document.body.append(sample);
      sample.getBoundingClientRect();
      await document.fonts.ready;
    }, { weight, text });
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#sample-' + weight });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    assert.ok(fonts.length && fonts.every(font => font.isCustomFont), `${weight}: ${JSON.stringify(fonts)}`);
  }
  assert.ok(failed, 'the test must exercise a failed font request');
});

test('workshop and wiki load nearby roles, recover missing resources and reveal icons on scroll', { timeout: 120_000 }, async t => {
  const { lab, web, context } = await openLabBrowser(t);
  const url = `http://${lab.host.profile.id}.${new URL(web.url).host}`;
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await checkWorkshop(t, context, url, viewport);
  }
});

async function checkWorkshop(t, context, url, viewport) {
  const page = await context.newPage();
  await page.setViewportSize(viewport);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('座位人数', { exact: true }).waitFor();
  await page.evaluate(() => { location.hash = 'wiki'; });
  const roles = page.locator('.wiki-role');
  await roles.first().locator('img').waitFor();
  const total = await roles.count();
  const shown = await roles.locator('img').count();
  t.diagnostic(`wiki at ${viewport.width}px: ${shown}/${total} images mounted`);
  assert.ok(shown > 0 && shown < total, 'offscreen wiki images must wait for scrolling');
  await roles.last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.wiki-group:last-of-type .wiki-role:last-child img')?.naturalWidth > 0);
  await page.getByRole('searchbox').fill('洗衣妇');
  await page.getByRole('button', { name: '查看洗衣妇的百科详情' }).click();
  await page.getByRole('heading', { name: '洗衣妇', level: 1 }).waitFor();
  await page.evaluate(() => { location.hash = 'scripts'; });
  const create = page.getByRole('button', { name: '新建剧本', exact: true }).first();
  await create.waitFor();
  let missing;
  await page.route('**/char-avatar/*.webp', route => {
    missing = new URL(route.request().url()).pathname;
    return route.fulfill({ status: 404, headers: { 'cache-control': 'public, max-age=600' } });
  }, { times: 1 });
  await create.click();
  const choices = page.locator('.script-role-option');
  await choices.first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.script-role-option img')].some(image =>
    new URL(image.src).searchParams.has('retry') && image.naturalWidth > 0));
  const retry = await page.locator('.script-role-option img[src*="retry="]').first().getAttribute('src');
  assert.equal(new URL(retry, page.url()).pathname, missing);
  const count = await choices.count();
  const initial = await choices.locator('img').count();
  assert.ok(initial > 0 && initial < count, 'offscreen images must wait for scrolling');
  t.diagnostic(`workshop at ${page.viewportSize().width}px: ${initial}/${count} images mounted, injected 404 recovered`);
  for (let i = 0; i < count; i += 8) {
    await choices.nth(i).evaluate(node => node.scrollIntoView({ behavior: 'instant', block: 'center' }));
    await choices.nth(i).locator('img').waitFor({ state: 'attached' });
  }
  await choices.last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => [...document.querySelectorAll('.script-role-option')].every(button =>
    button.querySelector('img')?.naturalWidth > 0));
  t.diagnostic(`decoded all ${count} icons after scrolling`);
  await choices.first().click();
  assert.equal(await choices.first().getAttribute('aria-pressed'), 'true');
  await page.locator('.script-editor__field--name input').fill('联调草稿');
  assert.equal(await choices.first().getAttribute('aria-pressed'), 'true');

  // Fail a texture only if WebGL is available. Both failure paths must expose
  // the same navigable list, with no remaining WebGL canvas.
  let failedTexture = false;
  await page.route('**/lobby3d/alpha.png', route => {
    failedTexture = true;
    return route.fulfill({ status: 404 });
  });
  await page.evaluate(() => { location.hash = 'lobby-3d'; });
  await page.locator('.lobby3d-page.is-fallback').waitFor();
  await page.locator('.lobby3d-stage canvas').waitFor({ state: 'detached' });
  await page.getByRole('navigation', { name: '星空大厅入口' }).getByRole('button', { name: '剧本工坊' }).click();
  await page.getByRole('dialog', { name: '剧本工坊' }).waitFor();
  t.diagnostic(failedTexture ? 'texture 404 fell back to list' : 'list available without WebGL');
  assert.deepEqual(errors, []);
  await page.close();
}
