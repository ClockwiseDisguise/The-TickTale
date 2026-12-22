import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { labDir } from '../deps.mjs';
import { createAccountContainer } from '../../apps/server/src/infrastructure/account-container.ts';
import { readServerConfig } from '../../apps/server/src/infrastructure/env.ts';
import { createServer } from '../../apps/server/src/server.ts';
import { snapshotSchema, roomViewSchema } from '../../packages/protocol/src/index.ts';
import { ProtocolClient } from './client.mjs';

export async function startRuntime({ storage = 'pglite' } = {}) {
  if (!['pglite', 'memory'].includes(storage)) throw new Error('联调仅支持独立本地存储');
  await mkdir(path.join(labDir, '.runtime'), { recursive: true });
  const runDir = await mkdtemp(path.join(labDir, '.runtime/run-'));
  const runId = randomBytes(12).toString('hex');
  // Do not merge process.env: never inherit deployed database, Redis or AI keys.
  const config = readServerConfig({
    TICKTALE_STORAGE: storage, HOST: '127.0.0.1',
    // Only this isolated loopback fixture creates local players through open admission.
    TICKTALE_REGISTRATION_PLUGINS: 'open',
    TICKTALE_PGLITE_DATA_DIR: path.join(runDir, 'database'),
    TICKTALE_COOKIE_NAME: `ticktale_lab_${runId}`,
  });
  const log = (level, message) => { void appendFile(path.join(runDir, 'server.log'), `${new Date().toISOString()} ${level} ${String(message)}\n`).catch(() => {}); };
  const logger = { info: message => log('INFO', message), warn: message => log('WARN', message), error: message => log('ERROR', message) };
  const container = await createAccountContainer(config, logger);
  const actors = new Map();
  let server, host, roomId, backendUrl;
  let stopped = false, closing, running, dirty = false, lastError;
  const seenSeats = new Set();
  const pendingActors = new Map();
  let playerNumber = 0;

  async function createActor(displayName) {
    const username = `lab_${actors.size}_${randomBytes(4).toString('hex')}`;
    const password = `Lab-${randomBytes(24).toString('base64url')}Aa1`;
    await container.accounts.register({
      username, password, displayName, email: `${username}-${runId}@qq.com`,
      admission: { pluginId: 'open', credentials: {} },
    });
    // Password validation and token signing stay inside the real account service.
    const grant = await container.accounts.login({ username, password, browserId: randomBytes(16).toString('hex') });
    const cookie = `${config.cookieName}=${grant.token}`;
    const client = new ProtocolClient(backendUrl, cookie);
    const actor = { profile: grant.profile, grant, cookie, client };
    actors.set(actor.profile.id, actor);
    await client.open();
    return actor;
  }
  async function roomSnapshot() {
    return snapshotSchema.parse(await host.client.request('session.get', { roomId }));
  }
  async function placeActor(actor, seatId) {
    let misplaced = false;
    for (let attempt = 0; attempt < 8 && !stopped; attempt++) {
      const current = (await roomSnapshot()).room;
      const seat = current.seatIds.indexOf(seatId) + 1;
      const occupant = current.members.find(member => member.seat === seat);
      if (!seat || current.status !== 'lobby' || occupant) {
        if (misplaced && current.status === 'lobby' && occupant?.accountId !== actor.profile.id) {
          await actor.client.request('room.stand', { roomId });
        }
        return;
      }
      try {
        const result = roomViewSchema.parse(await actor.client.request('room.sit', { roomId, seat }));
        const member = result.members.find(member => member.accountId === actor.profile.id);
        // room.sit takes a number, so a concurrent removal can renumber it.
        // Verify the actual stable identity and move this same actor if needed.
        if (result.seatIds[member.seat - 1] === seatId) return;
        misplaced = true;
      } catch (error) {
        if (!['seat-occupied', 'invalid-seat'].includes(error.code)) throw error;
      }
    }
    if (!stopped) throw new Error('座位连续变化，自动入座稍后重试；也可手动安排玩家。');
  }
  function reconcile() {
    if (stopped) return Promise.resolve();
    dirty = true;
    if (running) return running;
    running = (async () => {
      while (dirty && !stopped) {
        dirty = false;
        const snapshot = await roomSnapshot();
        const room = snapshot.room;
        if (room.status !== 'lobby') continue;
        if (!room.seatIds) throw new Error('原服务未返回稳定座位 ID，停止自动入座以避免重复创建玩家。');
        for (const seatId of room.seatIds) {
          if (stopped || seenSeats.has(seatId)) continue;
          let current = (await roomSnapshot()).room;
          let seat = current.seatIds.indexOf(seatId) + 1;
          if (!seat || current.status !== 'lobby') { seenSeats.add(seatId); continue; }
          if (current.members.some(member => member.seat === seat)) { seenSeats.add(seatId); continue; }
          let actor = pendingActors.get(seatId);
          if (!actor) {
            actor = await createActor(`玩家 ${++playerNumber}`);
            pendingActors.set(seatId, actor);
          }
          if (stopped) break;
          await actor.client.request('room.join', { roomId, roomKey });
          await placeActor(actor, seatId);
          seenSeats.add(seatId); pendingActors.delete(seatId);
          // Subscribe using the player's own authority; keep all players connected.
          await actor.client.request('session.get', { roomId });
          actor.client.reconnectListeners.add(() => {
            void actor.client.request('session.get', { roomId }).catch(error => logger.error(error.message));
          });
          dirty = true;
        }
      }
      lastError = undefined;
    })().catch(error => {
      lastError = error; logger.error(`自动入座失败：${error.message}`);
      if (!stopped) console.error(`[room-lab] 自动入座暂未完成：${error.message}`);
      throw error;
    })
      .finally(() => { running = undefined; });
    return running;
  }
  const roomKey = `Lab-${randomBytes(6).toString('hex')}`;
  async function close() {
    if (closing) return closing;
    stopped = true;
    closing = (async () => {
      await running?.catch(() => {});
      for (const actor of actors.values()) actor.client.close();
      if (server) await server.shutdown(); else await container.close();
    })();
    return closing;
  }
  try {
    server = await createServer({ config, container, logger });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    backendUrl = `http://127.0.0.1:${server.address().port}`;
    host = await createActor('说书人');
    const room = roomViewSchema.parse(await host.client.request('room.create', { title: '本地房间联调', roomKey, seatCount: 5, memberLimit: 64 }));
    roomId = room.id;
    await host.client.request('room.chooseStoryteller', { roomId, kind: 'human' });
    host.client.listeners.add(event => {
      if (event.type === 'session.updated' && event.roomId === roomId && event.payload.room.status === 'lobby'
        && event.payload.room.seatIds?.some(id => !seenSeats.has(id))) void reconcile().catch(() => {});
    });
    host.client.reconnectListeners.add(() => { void reconcile().catch(() => {}); });
    await reconcile();
    return { runDir, config, backendUrl, baseHost: `lab-${runId}.localhost`, actors, host, roomId,
      settled: reconcile, close, get error() { return lastError; } };
  } catch (error) { await close(); throw error; }
}
