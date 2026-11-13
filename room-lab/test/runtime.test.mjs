import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { serverRequire } from '../deps.mjs';
import { startRuntime } from '../src/runtime.mjs';
import { ProtocolClient } from '../src/client.mjs';
import { snapshotSchema } from '../../packages/protocol/src/index.ts';

test('real authentication, automatic seats and independent instances', { timeout: 90_000 }, async t => {
  const lab = await startRuntime({ storage: 'memory' });
  t.after(() => lab.close());
  await lab.settled();
  const snapshot = () => lab.host.client.request('session.get', { roomId: lab.roomId }).then(snapshotSchema.parse);
  const initial = await snapshot();
  assert.equal(initial.room.members.length, 6);
  assert.deepEqual(initial.room.members.filter(m => m.seat !== null).map(m => m.seat).sort(), [1, 2, 3, 4, 5]);

  assert.equal((await fetch(`${lab.backendUrl}/api/auth/me`)).status, 401);
  const player = [...lab.actors.values()].find(a => a.profile.id !== lab.host.profile.id);
  const me = await fetch(`${lab.backendUrl}/api/auth/me`, { headers: { cookie: player.cookie } });
  assert.equal((await me.json()).id, player.profile.id);
  const privateView = snapshotSchema.parse(await player.client.request('session.get', { roomId: lab.roomId }));
  assert.equal(privateView.configuration, undefined);
  assert.ok(initial.configuration);
  await assert.rejects(player.client.request('room.addSeat', { roomId: lab.roomId }), /storyteller|说书人|permission|权限|forbidden/i);

  await lab.host.client.request('room.addSeat', { roomId: lab.roomId });
  await lab.settled();
  assert.equal((await snapshot()).room.members.filter(m => m.seat !== null).length, 6);
  await lab.host.client.request('room.setSeatCount', { roomId: lab.roomId, seatCount: 9 });
  await lab.settled();
  assert.equal((await snapshot()).room.members.filter(m => m.seat !== null).length, 9);
  assert.equal(lab.actors.size, 10);

  await lab.host.client.request('room.removeSeat', { roomId: lab.roomId, seat: 2 });
  await lab.settled();
  assert.equal(lab.actors.size, 10, 'renumbering existing seats cannot create new accounts');
  assert.equal((await snapshot()).room.members.filter(m => m.seat !== null).length, 8);
  await player.client.request('room.stand', { roomId: lab.roomId });
  await lab.settled();
  assert.equal((await snapshot()).room.members.find(m => m.accountId === player.profile.id).seat, null,
    'explicit stand must not be undone by automatic filling');
  await lab.host.client.request('room.addSeat', { roomId: lab.roomId });
  await lab.settled();
  assert.equal(lab.actors.size, 11);
  assert.equal((await snapshot()).room.members.filter(m => m.seat !== null).length, 8);

  const other = await startRuntime({ storage: 'memory' });
  t.after(() => other.close());
  assert.notEqual(other.config.cookieName, lab.config.cookieName);
  assert.notEqual(other.baseHost, lab.baseHost);
  const foreign = await fetch(`${other.backendUrl}/api/auth/me`, { headers: { cookie: `${other.config.cookieName}=${player.grant.token}` } });
  assert.equal(foreign.status, 401);
  const invalid = new ProtocolClient(lab.backendUrl, `${lab.config.cookieName}=invalid`);
  t.after(() => invalid.close());
  await assert.rejects(invalid.open());
});

test('default storage is its own PGlite database and ignores deployment environment', { timeout: 90_000 }, async t => {
  const previous = process.env.TICKTALE_STORAGE;
  process.env.TICKTALE_STORAGE = 'database';
  t.after(() => { if (previous === undefined) delete process.env.TICKTALE_STORAGE; else process.env.TICKTALE_STORAGE = previous; });
  const lab = await startRuntime();
  t.after(() => lab.close());
  assert.equal(lab.config.storage, 'pglite');
  assert.match(lab.config.dataDir.replaceAll('\\', '/'), /\/room-lab\/\.runtime\/run-[^/]+\/database$/);
  assert.equal(lab.config.host, '127.0.0.1');
  assert.equal((await fetch(`${lab.backendUrl}/api/health`).then(r => r.json())).storage, 'pglite');
});

test('concurrent seat renumbering cannot permanently skip a new seat', { timeout: 30_000 }, async t => {
  const lab = await startRuntime({ storage: 'memory' });
  t.after(() => lab.close());
  const original = ProtocolClient.prototype.request;
  let interleaved = false;
  ProtocolClient.prototype.request = async function(type, payload) {
    if (type === 'room.sit' && payload.seat === 6 && !interleaved) {
      interleaved = true;
      await original.call(lab.host.client, 'room.removeSeat', { roomId: lab.roomId, seat: 1 });
    }
    return original.call(this, type, payload);
  };
  t.after(() => { ProtocolClient.prototype.request = original; });
  await lab.host.client.request('room.setSeatCount', { roomId: lab.roomId, seatCount: 7 });
  await lab.settled();
  const snapshot = snapshotSchema.parse(await lab.host.client.request('session.get', { roomId: lab.roomId }));
  assert.equal(interleaved, true);
  assert.equal(snapshot.room.seatCount, 6);
  assert.deepEqual(snapshot.room.members.filter(m => m.seat !== null).map(m => m.seat).sort(), [1, 2, 3, 4, 5, 6]);
});

test('automatic seating recovers after the background connection closes', { timeout: 30_000 }, async t => {
  const lab = await startRuntime({ storage: 'memory' });
  t.after(() => lab.close());
  const previous = lab.host.client.socket;
  previous.terminate();
  const deadline = Date.now() + 7000;
  while ((lab.host.client.socket === previous || lab.host.client.socket.readyState !== 1) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.ok(lab.host.client.socket !== previous && lab.host.client.socket.readyState === 1, 'background controller must reconnect');
  await lab.host.client.request('room.addSeat', { roomId: lab.roomId });
  await lab.settled();
  const snapshot = snapshotSchema.parse(await lab.host.client.request('session.get', { roomId: lab.roomId }));
  assert.equal(snapshot.room.members.filter(m => m.seat !== null).length, 6);
});

test('shutdown during real initialization closes resources that arrive later', { timeout: 30_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    '--import', pathToFileURL(serverRequire.resolve('tsx/esm')).href,
    fileURLToPath(new URL('./startup-exit.mjs', import.meta.url)),
  ], { timeout: 25_000, windowsHide: true, env: { ...process.env, TSX_DISABLE_CACHE: '1' } });
  assert.match(stdout, /正在启动独立数据库/);
  assert.match(stdout, /正在关闭联调服务/);
  assert.doesNotMatch(stdout, /房间联调：http/);
});
