import { describe, expect, it } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { settleDemoVote } from './vote-helpers';
import type { RoomEntry } from '../src/shared/types';
const entry = (viewer: RoomEntry['viewer'], scenario: RoomEntry['scenario'] = 'day'): RoomEntry => ({
  id: '123456', title: '测试房间', viewer, scenario, demo: true, mode: 'preview',
  profile: { id: 'me', username: 'me', displayName: '我', email: '', createdAt: 0 },
});
describe('本地演示边界', () => {
  it('普通玩家快照完全不包含其他角色真相与醉毒字段', () => {
    const snapshot = createDemoAdapter(entry('player')).getSnapshot();
    expect(snapshot.seats.length).toBe(7);
    expect(JSON.stringify(snapshot)).not.toMatch(/trueRole|trueFaction|poisoned|drunk|secretSeats/);
    expect(snapshot.seats[1]).not.toHaveProperty('roleId');
  });
  it('说书人投影独立提供角色真相', () => {
    const snapshot = createDemoAdapter(entry('storyteller')).getSnapshot();
    expect(snapshot.viewer).toBe('storyteller');
    expect('secretSeats' in snapshot).toBe(true);
  });
  it('正式网络入口缺少服务时不能被演示adapter当作成功', () => {
    expect(() => createDemoAdapter({ ...entry('player'), demo: false })).toThrow('服务');
  });
  it('发牌前必须所有座位落座并正确分配', () => {
    const adapter = createDemoAdapter({ ...entry('storyteller', 'setup'), mode: 'created' });
    expect(() => adapter.dispatch({ type: 'distribute' })).toThrow();
    adapter.dispatch({ type: 'script', id: 'tb' });
    adapter.dispatch({ type: 'fill' });
    adapter.dispatch({ type: 'randomize' });
    adapter.dispatch({ type: 'distribute' });
    expect(adapter.getSnapshot().phase).toBe('night');
    expect(() => adapter.dispatch({ type: 'addSeat' })).toThrow();
  });
  it('处决候选在所有提名结束前仍存活，处决与死亡分开', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    adapter.dispatch({ type: 'nominations' });
    adapter.dispatch({ type: 'demoNominate', id: 's2', actorId: 's1' });
    adapter.dispatch({ type: 'startVote' });
    for (let i = 0; i < 7; i++) settleDemoVote(adapter, true, true);
    expect(adapter.getSnapshot().candidateId).toBe('s2');
    expect(adapter.getSnapshot().seats.find(s => s.id === 's2')?.alive).toBe(true);
    adapter.dispatch({ type: 'endNominations' });
    expect(adapter.getSnapshot().dayStage).toBe('execution');
    adapter.dispatch({ type: 'execute', yes: false });
    expect(adapter.getSnapshot().seats.find(s => s.id === 's2')?.alive).toBe(true);
    expect(adapter.getSnapshot().dayStage).toBe('complete');
  });
  it('说书人断线暂停计时，不自动解散或结束', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    adapter.dispatch({ type: 'toggleConnection' });
    adapter.dispatch({ type: 'tick', now: Date.now() + 99999999 });
    expect(adapter.getSnapshot().paused).toBe(true);
    expect(adapter.getSnapshot().phase).toBe('day');
  });
  it('信息正式发放前玩家行动不能携带预判结果', () => {
    const adapter = createDemoAdapter(entry('player', 'night'));
    adapter.dispatch({ type: 'submitAction', ids: ['s2', 's7'] });
    expect(adapter.getSnapshot().myAction).not.toHaveProperty('result');
    expect(adapter.getSnapshot().myAction).not.toHaveProperty('canAdjust');
  });
  it('结算冻结残留投票并拒绝白天重复黎明', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    expect(() => adapter.dispatch({ type: 'dawn' })).toThrow();
    adapter.dispatch({ type: 'nominations' });
    adapter.dispatch({ type: 'demoNominate', id: 's2', actorId: 's1' });
    adapter.dispatch({ type: 'startVote' });
    adapter.dispatch({ type: 'forceFinish', faction: 'good' });
    const before = adapter.getSnapshot();
    expect(() => adapter.dispatch({ type: 'demoVote', yes: true })).toThrow();
    expect(adapter.getSnapshot()).toEqual(before);
  });
  it('死亡票消耗后复活再死也不能恢复', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    adapter.dispatch({ type: 'changeState', id: 's3', key: 'alive' });
    adapter.dispatch({ type: 'nominations' });
    adapter.dispatch({ type: 'demoNominate', id: 's2', actorId: 's1' });
    adapter.dispatch({ type: 'startVote' });
    settleDemoVote(adapter, true, true);
    adapter.dispatch({ type: 'changeState', id: 's3', key: 'alive' });
    adapter.dispatch({ type: 'changeState', id: 's3', key: 'alive' });
    expect(adapter.getSnapshot().seats.find(seat => seat.id === 's3')?.deadVoteUsed).toBe(true);
  });
  it('说书人裁定唯一恶魔死亡立即冻结并结算', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    adapter.dispatch({ type: 'changeState', id: 's7', key: 'alive' });
    expect(adapter.getSnapshot().phase).toBe('finished');
    expect(adapter.getSnapshot().winner).toBe('good');
    expect(() => adapter.dispatch({ type: 'nominations' })).toThrow();
  });
  it('错过deadline且tick尚未运行时拒绝投票和技能', () => {
    const player = createDemoAdapter(entry('player', 'night'));
    expect(() => player.dispatch({ type: 'submitAction', ids: ['s2', 's7'], now: Date.now() + 999999 })).toThrow('时间');
    expect(player.getSnapshot().myAction?.stage).toBe('choose');
    const host = createDemoAdapter(entry('storyteller'));
    host.dispatch({ type: 'nominations' }); host.dispatch({ type: 'demoNominate', actorId: 's1', id: 's2' }); host.dispatch({ type: 'startVote' });
    expect(() => host.dispatch({ type: 'demoVote', yes: true, now: Date.now() + 999999 })).toThrow('窗口');
    expect(host.getSnapshot().nomination?.cursor).toBe(0);
  });
  it('旧投票请求不能误投到下一名玩家', () => {
    const adapter = createDemoAdapter(entry('storyteller'));
    adapter.dispatch({ type: 'nominations' }); adapter.dispatch({ type: 'demoNominate', actorId: 's1', id: 's2' }); adapter.dispatch({ type: 'startVote' });
    adapter.dispatch({ type: 'demoVote', yes: true, voterId: 's3', voteTargetId: 's2' });
    adapter.dispatch({ type: 'tick', now: adapter.getSnapshot().deadline! });
    expect(() => adapter.dispatch({ type: 'demoVote', yes: true, voterId: 's3', voteTargetId: 's2' })).toThrow();
    expect(adapter.getSnapshot().nomination?.cursor).toBe(1);
  });
  it('夜晚攻击杀死最后恶魔后立即结算', () => {
    const adapter = createDemoAdapter(entry('storyteller', 'night'));
    adapter.dispatch({ type: 'changeState', id: 's6', key: 'alive' });
    for (let i = 0; i < 10; i++) {
      const snapshot = adapter.getSnapshot();
      const action = 'queue' in snapshot ? snapshot.queue.find(item => item.status === 'active') : undefined;
      if (action?.roleId === 'Imp') break;
      adapter.dispatch({ type: 'skip' });
    }
    adapter.dispatch({ type: 'submitAction', ids: ['s7'] });
    adapter.dispatch({ type: 'resolve', yes: true });
    expect(adapter.getSnapshot().phase).toBe('finished');
    expect(adapter.getSnapshot().winner).toBe('good');
  });
});
