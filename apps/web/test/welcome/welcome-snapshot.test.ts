import { expect, it } from 'vitest';
import { welcomeRoom, welcomeSnapshot } from '../../src/features/welcome/welcomeSnapshot';
import { profile } from '../fixtures/snapshots';

it('seats the viewer first with their own name and avatar', () => {
  const current = { ...profile, avatar: '/avatars/me.png' };
  const snapshot = welcomeSnapshot(current);
  expect(welcomeRoom(current).profile).toBe(current);
  expect(snapshot.viewer).toBe('player');
  expect(snapshot.selfSeatId).toBe(snapshot.seats[0]!.id);
  expect(snapshot.seats[0]).toMatchObject({ name: current.displayName, avatar: current.avatar, alive: true });
  expect(snapshot.roomMembers.find(member => member.seat === 1)?.self).toBe(true);
  expect(snapshot.seats).toHaveLength(7);
  expect(snapshot.seats.filter(seat => !seat.alive)).toHaveLength(1);
});

it('carries the nomination the voting panel reads', () => {
  const snapshot = welcomeSnapshot(profile);
  expect(snapshot.phase).toBe('day');
  expect(snapshot.dayStage).toBe('vote');
  expect(snapshot.manualProgression).toBe(true);
  expect(snapshot.myRole).toEqual({ roleId: 'Fortuneteller', faction: 'good' });
  expect(snapshot.nomination?.order).toHaveLength(snapshot.seats.length);
  expect(snapshot.nomination!.cursor).toBeLessThan(snapshot.nomination!.order.length);
  expect(snapshot.voteResults.at(-1)?.ballots).toBeTruthy();
  expect(snapshot.candidateId).toBe('seat-7');
  expect(snapshot.voteThreshold).toBe(4);
});