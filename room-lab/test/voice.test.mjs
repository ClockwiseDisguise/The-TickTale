import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { importWeb, rootDir, serverRequire, webDir } from '../deps.mjs';
import { createTestServer, captchaInput, PASSWORD, ROOM_KEY } from '../../apps/server/test/support/server-fixture.ts';
import { PROTOCOL_VERSION } from '../../packages/protocol/src/version.ts';

const WebSocket = serverRequire('ws');
const host = '127.0.0.1';

// A fake microphone still goes through real capture, Opus, mediasoup, and playback.
// Probe the final gain node, since packet counts alone can hide silent audio.
function observePlayback(entry) {
  window.entry = entry;
  window.peak = 0;
  window.streams = [];
  window.joins = 0;
  window.peers = [];
  window.playbackContexts = new Set();
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(...args) {
      super(...args);
      window.peers.push(this);
    }
  };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (this.url.endsWith('/ws/voice') && JSON.parse(data).action === 'join') {
      window.mediaSocket = this;
      window.joins++;
    }
    return send.call(this, data);
  };
  const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async options => {
    const stream = await capture(options);
    window.streams.push(stream);
    return stream;
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, ...args) {
    if (destination === this.context.destination) {
      window.playbackContexts.add(this.context);
      const meter = this.context.createAnalyser();
      const samples = new Float32Array(meter.fftSize);
      connect.call(this, meter);
      const timer = setInterval(() => {
        if (meter.context.state === 'closed') return clearInterval(timer);
        meter.getFloatTimeDomainData(samples);
        window.peak = Math.max(window.peak, ...samples);
      }, 25);
    }
    return connect.call(this, destination, ...args);
  };
}

test('public and private voice on desktop and mobile, isolated audio and independent game connection', { timeout: 120_000 }, async t => {
  const executablePath = process.env.LAB_BROWSER_EXECUTABLE ?? [
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync);
  assert.ok(executablePath, '请设置 LAB_BROWSER_EXECUTABLE 指向 Chrome 或 Edge');
  const relay = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: path.join(rootDir, 'apps/voice-sfu'), stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, VOICE_PUBLIC_IP: host, VOICE_CONTROL_PORT: '43211', VOICE_UDP_PORT: '43212', VOICE_TCP_PORT: '43213' },
  });
  let app, web, browser;
  t.after(async () => {
    relay.kill();
    await browser?.close();
    await web?.close();
    await app?.shutdown();
  });
  await Promise.race([once(relay.stdout, 'data'), once(relay, 'exit').then(() => { throw Error('语音转发未启动，请检查 worker 与端口'); })]);
  app = await createTestServer({}, { env: { TICKTALE_VOICE_URL: 'ws://127.0.0.1:43211' } });
  await app.services.administration.setRoleByUsername('traveler', 'admin');
  app.listen(0, host);
  await once(app, 'listening');
  const base = 'http://' + host + ':' + app.address().port;
  const { createServer } = await importWeb('vite');
  const html = `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module">
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { GameRoom } from "/src/features/game/GameRoom.tsx";
    import { ToastViewport } from "/src/shared/ui/ToastViewport.tsx";
    import "/src/styles/app.css";
    createRoot(document.getElementById("root")).render(React.createElement(React.Fragment, null,
      React.createElement(GameRoom, { room: window.entry, onLeave(){}, onProfile(){} }), React.createElement(ToastViewport)));
  </script></body></html>`;
  web = await createServer({
    root: webDir, envFile: false, configFile: path.join(webDir, 'vite.config.ts'), logLevel: 'error',
    cacheDir: path.join(rootDir, '.cache/public-voice-vite'),
    server: { host, port: 15389, strictPort: true, proxy: { '/api': { target: base }, '/ws': { target: base, ws: true } } },
    plugins: [{ name: 'voice-smoke', configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/voice.html') return next();
        res.setHeader('content-type', 'text/html');
        res.end(await server.transformIndexHtml('/voice.html', html));
      });
    } }],
  });
  await web.listen();
  browser = await chromium.launch({ executablePath, headless: true, args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  ] });

  // Measure complete UI operations, including the click and the next observable result.
  const elapsed = (label, started) => t.diagnostic(`${label} ${Math.round(performance.now() - started)} ms`);
  async function checkReleased(page) {
    await page.waitForFunction(() =>
      window.streams.every(s => s.getTracks().every(track => track.readyState === 'ended')) &&
      window.peers.every(peer => peer.signalingState === 'closed') &&
      [...window.playbackContexts].every(ctx => ctx.state === 'closed') &&
      window.mediaSocket.readyState === WebSocket.CLOSED, undefined, { timeout: 5000 });
  }

  async function participant(username, width, viewer, roomId, seat = 1) {
    const mobile = width < 900;
    const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
    const login = await ctx.request.post(base + '/api/auth/login', { data: { username, password: PASSWORD, ...captchaInput(app) } });
    assert.ok(login.ok());
    const { profile } = await login.json();
    const room = await ctx.request.post(base + '/api/rooms' + (roomId ? '/' + roomId + '/join' : ''), {
      data: roomId ? { roomKey: ROOM_KEY } : { title: '公共语音测试', seatCount: 5, roomKey: ROOM_KEY },
    });
    assert.ok(room.ok());
    roomId ??= (await room.json()).id;
    if (viewer === 'player') {
      const cookie = (await ctx.cookies()).map(c => c.name + '=' + c.value).join('; ');
      const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: base, headers: { cookie } });
      try {
        await once(socket, 'open');
        socket.send(JSON.stringify({ type: 'room.sit', kind: 'request', requestId: crypto.randomUUID(),
          version: PROTOCOL_VERSION, payload: { roomId, seat } }));
        assert.equal(JSON.parse((await once(socket, 'message'))[0].toString()).ok, true);
      } finally { socket.terminate(); }
    }
    const page = await ctx.newPage();
    await page.addInitScript(observePlayback, { profile, mode: viewer === 'storyteller' ? 'created' : 'joined',
      id: roomId, title: '公共语音测试', viewer });
    await page.goto('http://127.0.0.1:15389/voice.html');
    if (mobile) {
      await page.locator('.mobile-room-header .voice-join').waitFor({ timeout: 5000 });
      assert.equal(await page.locator('.game-app > .voice-strip').count(), 0);
      await page.getByRole('button', { name: '更多设置' }).click();
      await page.getByRole('button', { name: '声音设置' }).click();
      await page.getByRole('button', { name: '完成', exact: true }).click();
      assert.equal(await page.evaluate(() => window.joins), 0);
    }
    await page.locator('.voice-join').waitFor();
    const started = performance.now();
    await page.locator('.voice-join').click();
    await page.locator('.voice-channel').waitFor();
    elapsed(`join ${viewer} ${width}px`, started);
    assert.equal(await page.evaluate(() => window.streams.length), 0);
    return { page, roomId, mic: page.locator('.voice-strip .voice-mic') };
  }

  const narrator = await participant('traveler', 1366, 'storyteller');
  const player = await participant('player1', 390, 'player', narrator.roomId);
  const listener = await participant('observer', 320, 'spectator', narrator.roomId);
  assert.equal(await listener.mic.count(), 0);
  const audible = actor => actor.page.waitForFunction(() => window.peak > 0.01);
  const publicStart = performance.now();
  await narrator.mic.click();
  await Promise.all([audible(listener), audible(player)]);
  elapsed('public mic to both listeners', publicStart);
  await player.mic.click();
  await audible(narrator);
  await narrator.page.locator('.voice-seat.is-speaking').first().waitFor();
  // A temporary media interruption must not tear down the established call.
  await narrator.page.evaluate(() => {
    const pc = window.peers.find(p => p.connectionState === 'connected' && p.getSenders().some(s => s.track));
    Object.defineProperty(pc, 'connectionState', { value: 'disconnected', configurable: true });
    pc.dispatchEvent(new Event('connectionstatechange'));
    delete pc.connectionState;
    pc.dispatchEvent(new Event('connectionstatechange'));
    const track = window.streams.at(-1).getAudioTracks()[0];
    track.dispatchEvent(new Event('mute'));
    track.dispatchEvent(new Event('unmute'));
  });
  // Exercise the voice connection alone. The game and invitation socket remain online.
  const reconnectStart = performance.now();
  await player.page.evaluate(() => window.mediaSocket.dispatchEvent(new CloseEvent('close', { code: 1006 })));
  await player.page.waitForFunction(() => window.joins === 2, undefined, { timeout: 6000 });
  await player.mic.waitFor();
  assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
  assert.equal(await player.page.evaluate(() => window.streams.length), 1);
  await player.page.evaluate(() => { window.peak = 0; });
  await audible(player);
  elapsed('public interruption to playback', reconnectStart);
  await player.page.locator('.voice-channel').click();
  const mute = player.page.locator('.voice-person button').first();
  await mute.click();
  await player.page.waitForTimeout(400);
  await player.page.evaluate(() => { window.peak = 0; });
  await player.page.waitForTimeout(1200);
  assert.ok(await player.page.evaluate(() => window.peak < 0.001));
  await mute.click();
  await audible(player);
  const audioStats = await player.page.evaluate(async () => {
    const incoming = [];
    for (const pc of window.peers.filter(peer => peer.connectionState === 'connected')) {
      const reports = await pc.getStats();
      for (const report of reports.values()) {
        if (report.type === 'inbound-rtp' && report.kind === 'audio') {
          const { packetsReceived, packetsLost, bytesReceived, jitter } = report;
          incoming.push({ packetsReceived, packetsLost, bytesReceived, jitterMs: jitter * 1000 });
        }
      }
    }
    return incoming;
  });
  assert.ok(audioStats.some(row => row.packetsReceived > 0 && row.bytesReceived > 0));
  t.diagnostic('public inbound after reconnect ' + JSON.stringify(audioStats));
  await player.page.getByRole('button', { name: '完成', exact: true }).click();
  await player.page.getByRole('button', { name: '聊天', exact: true }).click();
  const visibility = hidden => player.page.evaluate(hidden => {
    if (hidden) Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    else delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await visibility(true);
  await visibility(false);
  const stopped = () => player.page.waitForFunction(() => window.streams.every(s => s.getTracks().every(t => t.readyState === 'ended')));
  await stopped();
  await narrator.page.locator('.voice-seat.is-speaking').first().waitFor({ state: 'hidden' });
  assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
  await player.mic.click();
  await narrator.page.locator('.voice-seat.is-speaking').first().waitFor();
  const returnToCall = async receiver => {
    await visibility(true);
    await stopped();
    assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
    await receiver.page.waitForTimeout(500);
    await receiver.page.evaluate(() => { window.peak = 0; });
    const started = performance.now();
    await visibility(false);
    await player.page.locator('.voice-strip .voice-mic[aria-pressed=true]').waitFor({ timeout: 6000 });
    await player.page.getByText(receiver === narrator ? '公聊已恢复开麦' : '私聊已恢复开麦', { exact: true }).waitFor({ timeout: 3000 });
    await audible(receiver);
    elapsed(receiver === narrator ? 'foreground to public playback' : 'foreground to private playback', started);
  };
  await returnToCall(narrator);
  assert.equal(await narrator.page.evaluate(() => window.joins), 1);
  assert.equal(await narrator.mic.getAttribute('aria-pressed'), 'true');
  await player.mic.click();
  await stopped();
  const captures = await player.page.evaluate(() => window.streams.length);
  await visibility(true);
  await visibility(false);
  await player.page.waitForTimeout(600);
  assert.equal(await player.page.evaluate(() => window.streams.length), captures);
  assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
  await player.page.locator('.voice-channel').click();
  const leaveStart = performance.now();
  await player.page.getByRole('button', { name: '退出语音', exact: true }).click();
  await checkReleased(player.page);
  elapsed('leave to media release', leaveStart);
  await narrator.page.locator('.voice-channel', { hasText: '2 人' }).waitFor();

  const friend = await participant('player3', 1366, 'player', narrator.roomId, 2);
  await player.page.locator('.voice-join').click();
  await player.page.locator('.voice-channel').waitFor();
  await player.page.getByRole('button', { name: '进入对话：player3' }).click();
  const invite = player.page.getByRole('button', { name: '发起语音私聊' });
  await invite.waitFor({ timeout: 5000 });
  await invite.click();
  await friend.page.getByRole('button', { name: '拒绝', exact: true }).click();
  await player.page.locator('.voice-invitation').waitFor({ state: 'hidden' });
  assert.match(await player.page.locator('.voice-channel').innerText(), /4\s+人/);
  await player.page.waitForTimeout(3100);
  await player.mic.click();
  await player.page.locator('.voice-strip .voice-mic[aria-pressed=true]').waitFor();
  await invite.click();
  await friend.page.getByRole('button', { name: '接听', exact: true }).click();
  await Promise.all([player, friend].map(actor => actor.page.locator('.voice-private .voice-mic').waitFor()));
  await stopped();
  assert.equal(await player.page.locator('.mobile-room-header .voice-private').count(), 1);
  await narrator.page.locator('.voice-channel', { hasText: '2 人' }).waitFor();
  await narrator.page.locator('.voice-seat.is-private').first().waitFor();
  assert.equal(await narrator.page.locator('.voice-seat.is-private').count(), 2);
  const reset = async actors => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await Promise.all(actors.map(actor => actor.page.evaluate(() => { window.peak = 0; })));
  };
  const silent = async actor => assert.ok(await actor.page.evaluate(() => window.peak < 0.001));
  await reset([player, friend]);
  await player.page.waitForTimeout(600);
  await silent(player);
  await silent(friend);
  await narrator.mic.click();
  await reset([listener, narrator]);
  const privateStart = performance.now();
  await player.mic.click();
  await audible(friend);
  elapsed('private mic to playback', privateStart);
  await returnToCall(friend);
  await friend.mic.click();
  await audible(player);
  await player.page.waitForTimeout(650);
  await silent(listener);
  await silent(narrator);
  await player.page.getByRole('button', { name: '挂断私聊', exact: true }).click();
  for (const actor of [player, friend]) await actor.page.getByRole('button', { name: '回到公聊', exact: true }).waitFor();
  await Promise.all([player, friend].map(actor => checkReleased(actor.page)));
  await narrator.page.locator('.voice-seat.is-private').first().waitFor({ state: 'hidden' });
  await player.page.locator('.voice-join').click();
  await player.mic.waitFor();
  assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
  await player.page.locator('.voice-channel').click();
  await player.page.getByRole('button', { name: '退出语音', exact: true }).click();
  await narrator.page.locator('.voice-channel', { hasText: '2 人' }).waitFor();

  // Neither player has to join the public channel first. Closing one page releases both grants.
  await friend.page.getByRole('tab', { name: '聊天室' }).click();
  await friend.page.locator('.chat-channels button[title="player1"]').click();
  await friend.page.getByRole('button', { name: '发起语音私聊' }).click();
  await player.page.getByRole('button', { name: '接听', exact: true }).click();
  await player.page.locator('.voice-private .voice-mic').waitFor();
  await friend.page.evaluate(() => { window.peak = 0; });
  await player.mic.click();
  await audible(friend);
  await player.page.locator('.voice-private .voice-mic[aria-pressed=true]').waitFor();
  await visibility(true);
  await stopped();
  const beforeHangup = await player.page.evaluate(() => window.streams.length);
  await friend.page.close();
  await player.page.getByRole('button', { name: '回到公聊', exact: true }).waitFor();
  await visibility(false);
  await player.page.locator('.voice-join').click();
  await player.mic.waitFor();
  assert.equal(await player.mic.getAttribute('aria-pressed'), 'false');
  assert.equal(await player.page.evaluate(() => window.streams.length), beforeHangup);
  await player.page.locator('.voice-channel').click();
  await player.page.getByRole('button', { name: '退出语音', exact: true }).click();

  const other = await participant('player2', 1280, 'storyteller');
  await other.page.waitForTimeout(1200);
  assert.equal(await other.page.evaluate(() => window.peak), 0);
  assert.match(await other.page.locator('.voice-channel').innerText(), /1 人/);
  await other.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
  });
  await other.mic.click();
  await other.page.getByText('麦克风权限未开启，仍可收听', { exact: true }).waitFor();
  const status = async () => {
    const response = await narrator.page.request.get(base + '/api/admin/voice');
    assert.ok(response.ok());
    return response.json();
  };
  const before = await status();
  assert.equal(before.rooms.length, 2);
  assert.ok(before.relay.totalBytes > 0 && before.relay.rttMs >= 0);
  assert.ok(Number.isFinite(before.relay.cpuPercent));
  await other.page.getByText('房间管理', { exact: true }).first().click();
  await other.page.getByRole('button', { name: '暂停语音', exact: true }).click();
  await other.page.getByRole('button', { name: '确认暂停', exact: true }).click();
  await other.page.getByRole('button', { name: '恢复语音', exact: true }).waitFor();
  const paused = (await status()).rooms.find(row => row.roomId === other.roomId);
  assert.ok(paused.hostPaused && paused.members === 0);
  assert.match(await narrator.page.locator('.voice-channel').innerText(), /2 人/);
  await other.page.getByRole('button', { name: '恢复语音', exact: true }).click();
  await other.page.locator('.voice-join').waitFor();
  assert.equal((await status()).rooms.length, 1);
  relay.kill();
  await narrator.page.locator('.voice-join').waitFor();
  assert.equal(await narrator.page.locator('.room-status').innerText(), '已连接');
  await Promise.all([narrator, player, listener, other].map(actor => checkReleased(actor.page)));
});
