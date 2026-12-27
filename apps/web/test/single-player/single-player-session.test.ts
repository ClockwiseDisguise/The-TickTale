import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, type SimulationOperation, type SimulationResponse, type SimulationState, type SnapshotDto } from '@ticktale/protocol';
import { SimulationSession } from '../../src/features/single-player/session';

function state(id = 'simulation-one', viewer = 'host', clockNow = 1_000): SimulationState {
  return { id, mode: 'manual', hostId: 'host', clockNow, actors: [{ id: 'host', name: '说书人', seat: null, storyteller: true }, { id: 'player', name: '玩家', seat: 1, storyteller: false }], tasks: [], snapshot: { serverTime: clockNow, room: { id: '123456' }, game: { self: { role: viewer } } } as SnapshotDto };
}
function deferred() { let resolve!: (value: SimulationResponse) => void; const promise = new Promise<SimulationResponse>(done => { resolve = done; }); return { promise, resolve }; }

describe('single-player identity transport', () => {
  it('回退后拒绝排队的旧提交，重新连接只读取恢复后的日志', async () => {
    const live = (version: number, journalHead: number): SimulationState => {
      const current = state();
      current.snapshot.game!.journalHead = journalHead;
      return { ...current, mode: 'live-storytelling', liveSave: { id: 'save', version, name: '存档', phase: '第 1 夜',
        seatCount: 5, scriptName: null, finished: false, createdAt: 1, updatedAt: 10 } };
    };
    const operations: SimulationOperation[] = [];
    const session = new SimulationSession(live(8, 30), async (_, op) => {
      operations.push(op);
      return { state: live(9, 10) };
    });
    const old: number[] = [], current: number[] = [];
    const connect = (heads: number[]) => session.connectionFactory('host')('123456',
      next => heads.push(next.game!.journalHead), () => {}, () => {});
    const previous = connect(old);
    const request = { type: 'undo', step: 4, expectedVersion: 8 } as const;
    const completed = session.live(request);
    const queued = session.live({ type: 'lock' });
    await completed;
    await expect(queued).rejects.toThrow('进度已变更');
    await expect(session.live(request)).rejects.toThrow('重新选择');
    await expect(previous.request({ type: 'session.get', payload: { roomId: '123456' } })).rejects.toThrow();
    connect(current);
    previous.dispose();
    await session.refresh();
    expect(old).toEqual([30]);
    expect(current).toEqual([10, 10]);
    expect(operations).toEqual([request, { type: 'snapshot', actorId: 'host' }]);
    session.dispose();
  });

  it('returns user operation failures to their caller without replacing the persistent read status', async () => {
    const session = new SimulationSession(state(), async () => { throw new Error('推进失败'); });
    await expect(session.progress('task-one')).rejects.toThrow('推进失败');
    expect(session.getSnapshot().error).toBe('');
    const connection = session.connectionFactory('host')('123456', () => {}, () => {}, () => {});
    await expect(connection.request({ type: 'game.command', payload: { roomId: '123456', command: { type: 'enterNight' } } })).rejects.toThrow('推进失败');
    expect(session.getSnapshot().error).toBe('');
    session.dispose();
  });

  it('binds the original request envelope to its issuing identity and returns the journal result', async () => {
    const operations: SimulationOperation[] = [];
    const session = new SimulationSession(state(), async (_id, operation) => { operations.push(operation); return { state: state('simulation-one', 'host'), result: { entries: ['private journal'] } }; });
    const connection = session.connectionFactory('host')('123456', () => {}, () => {}, () => {});
    session.selectActor('player');
    const result = await connection.request({ type: 'session.journal', payload: { roomId: '123456', afterOffset: 0, epoch: 'truth' } });
    expect(operations[0]).toMatchObject({ type: 'request', actorId: 'host', request: { kind: 'request', version: PROTOCOL_VERSION, requestId: expect.any(String), type: 'session.journal' } });
    expect(result).toEqual({ entries: ['private journal'] });
    session.dispose();
  });

  it('routes delayed snapshots to their own identity without replacing the selected view', async () => {
    const old = deferred(); const selected = deferred(); let calls = 0;
    const session = new SimulationSession(state(), () => ++calls === 1 ? old.promise : selected.promise);
    const received: string[] = [];
    session.connectionFactory('player')('123456', next => received.push(next.game!.self!.role!), () => {}, () => {});
    const first = session.refresh('host'); session.selectActor('player'); const second = session.refresh('player');
    selected.resolve({ state: state('simulation-one', 'player', 3_000) }); await second;
    old.resolve({ state: state('simulation-one', 'host', 2_000) }); await first;
    expect(session.getSnapshot().selectedActorId).toBe('player');
    expect(session.getSnapshot().state.clockNow).toBe(3_000);
    expect(received).toEqual(['player']);
    session.dispose();
  });

  it('ignores responses from the previous simulation after a restart', async () => {
    const old = deferred();
    const session = new SimulationSession(state(), (_id, operation) => operation.type === 'restart' ? Promise.resolve({ state: state('simulation-two') }) : old.promise);
    const refresh = session.refresh(); await session.restart();
    old.resolve({ state: state('simulation-one', 'host', 90_000) }); await refresh;
    expect(session.getSnapshot().state.id).toBe('simulation-two');
    expect(session.getSnapshot().state.clockNow).toBe(1_000);
    session.dispose();
  });

  it('interpolates elapsed client time and recalibrates from authoritative snapshots', async () => {
    let clientNow = 20_000;
    const old = deferred(); const latest = deferred(); let calls = 0;
    const session = new SimulationSession(state(), (_id, operation) => operation.type === 'restart'
      ? Promise.resolve({ state: state('simulation-two') })
      : ++calls === 1 ? old.promise : latest.promise, 'host', () => clientNow);
    clientNow += 750;
    expect(session.now()).toBe(1_750);
    const first = session.refresh('host');
    const second = session.refresh('player');
    latest.resolve({ state: state('simulation-one', 'player', 3_000) }); await second;
    expect(session.now()).toBe(3_000);
    clientNow += 500;
    old.resolve({ state: state('simulation-one', 'host', 2_000) }); await first;
    expect(session.now()).toBe(3_500);
    await session.restart();
    expect(session.now()).toBe(1_000);
    clientNow += 250;
    expect(session.now()).toBe(1_250);
    session.dispose();
  });

  it('forwards the explicit requested duration and carries the current identity', async () => {
    const operations: SimulationOperation[] = [];
    const session = new SimulationSession(state(), async (_id, operation) => { operations.push(operation); return { state: state('simulation-one', 'player', 6_000) }; }, 'host', () => 0);
    session.selectActor('player');
    expect(session.now()).toBe(1_000);
    await session.advance(5);
    expect(operations).toEqual([{ type: 'advance', seconds: 5, actorId: 'player' }]);
    expect(session.now()).toBe(6_000);
    session.dispose();
  });

  it('recovers a failed background read without retaining a stale room error', async () => {
    let fail = true;
    const session = new SimulationSession(state(), async () => { if (fail) throw new Error('暂时断线'); return { state: state() }; });
    const statuses: string[] = []; const errors: string[] = [];
    session.connectionFactory('host')('123456', () => {}, status => statuses.push(status), error => errors.push(error));
    await expect(session.refresh()).rejects.toThrow('暂时断线');
    fail = false; await session.refresh();
    expect(statuses).toContain('disconnected');
    expect(statuses.at(-1)).toBe('connected');
    expect(errors).toEqual([]);
    expect(session.getSnapshot().error).toBe('');
    session.dispose();
  });
});
