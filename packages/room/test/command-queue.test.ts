import type { RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createRoomCommandQueue } from '../src/index.js';

describe('room command queue', () => {
  it('holds later commands for one room while other rooms remain independent', async () => {
    const queue = createRoomCommandQueue();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const first = queue.run('one' as RoomId, async () => { events.push('first'); await gate; events.push('done'); });
    const second = queue.run('one' as RoomId, () => { events.push('second'); return 2; });
    await queue.run('two' as RoomId, () => { events.push('other'); });
    expect(events).toEqual(['first', 'other']);
    release();
    await first;
    expect(await second).toBe(2);
    expect(events).toEqual(['first', 'other', 'done', 'second']);
  });

  it('propagates failures to their caller without poisoning the queue', async () => {
    const queue = createRoomCommandQueue();
    const error = new Error('failed command');
    const failure = queue.run('one' as RoomId, () => { throw error; });
    const next = queue.run('one' as RoomId, () => 'next');
    await expect(failure).rejects.toBe(error);
    expect(await next).toBe('next');
    expect(await queue.run('one' as RoomId, () => 'after idle')).toBe('after idle');
  });
});
