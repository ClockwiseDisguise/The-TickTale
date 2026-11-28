import type { RoleDto } from '@ticktale/protocol';
import type { RoomEntry, UserProfile } from '../../shared/types';
import type { GameSnapshot, RoomMember, Seat } from '../game/model';

const ROLES: RoleDto[] = [
  { id: 'washerwoman', name: '洗衣妇', icon: 'Washerwoman', team: 'townsfolk', enabled: true },
  { id: 'librarian', name: '图书管理员', icon: 'Librarian', team: 'townsfolk', enabled: true },
  { id: 'investigator', name: '调查员', icon: 'Investigator', team: 'townsfolk', enabled: true },
  { id: 'empath', name: '共情者', icon: 'Empath', team: 'townsfolk', enabled: true },
  { id: 'fortuneteller', name: '占卜师', icon: 'Fortuneteller', team: 'townsfolk', enabled: true },
  { id: 'drunk', name: '酒鬼', icon: 'Drunk', team: 'outsider', enabled: true },
  { id: 'butler', name: '管家', icon: 'Butler', team: 'outsider', enabled: true },
  { id: 'poisoner', name: '投毒者', icon: 'Poisoner', team: 'minion', enabled: true },
  { id: 'imp', name: '小恶魔', icon: 'Imp', team: 'demon', enabled: true },
];

const NEIGHBOURS: { id: string; name: string; avatar: string; host?: boolean }[] = [
  { id: 'demo-cold-recorder', name: '冷面书记', avatar: '/persona-avatar/cold-recorder.webp', host: true },
  { id: 'demo-haughty-miss', name: '傲娇小姐', avatar: '/persona-avatar/haughty-miss.webp' },
  { id: 'demo-old-letter', name: '旧信使', avatar: '/persona-avatar/old-letter.webp' },
  { id: 'demo-pink-elf', name: '粉精灵', avatar: '/persona-avatar/pink-elf.webp' },
  { id: 'demo-smiling-fox', name: '笑面狐', avatar: '/persona-avatar/smiling-fox.webp' },
  { id: 'demo-timid-canary', name: '怯雀', avatar: '/persona-avatar/timid-canary.webp' },
];

const seatId = (number: number) => `seat-${number}`;

export function welcomeRoom(profile: UserProfile): RoomEntry {
  return { id: '731204', title: '鸦影镇 · 今夜无眠', viewer: 'player', profile, mode: 'joined' };
}

/**
 * 欢迎页的静态对局快照：只需支持真实对局面板只读渲染，不参与任何写操作。
 * 1 号座位代表当前用户，头像与昵称随个人资料变化。
 */
export function welcomeSnapshot(profile: UserProfile): GameSnapshot {
  const seats: Seat[] = [
    { id: seatId(1), number: 1, playerId: profile.id, name: profile.displayName, avatar: profile.avatar, online: true, alive: true, deadVoteUsed: false },
    ...NEIGHBOURS.map((neighbour, index) => ({
      id: seatId(index + 2), number: index + 2, playerId: neighbour.id, name: neighbour.name, avatar: neighbour.avatar,
      online: neighbour.id !== 'demo-pink-elf', alive: neighbour.id !== 'demo-old-letter', deadVoteUsed: false,
    })),
  ];
  const roomMembers: RoomMember[] = seats.map((seat, index) => ({
    id: seat.playerId!, name: seat.name!, avatar: seat.avatar, seat: seat.number,
    host: index === 1, storyteller: false, self: seat.id === seatId(1),
  }));
  return {
    viewer: 'player',
    manualProgression: true,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
    aiSpeech: { preset: 'balanced' },
    phase: 'day', dayStage: 'vote', round: 1,
    scriptId: 'tb',
    script: { id: 'tb', name: '暗流涌动', roles: ROLES.map(role => role.id), minPlayers: 5, maxPlayers: 15 },
    roles: ROLES,
    setupChoices: [],
    seats,
    selfSeatId: seatId(1),
    roomMembers,
    personas: [],
    times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 3 },
    paused: false,
    startedAt: 0,
    checklist: [],
    network: { connection: 'connected', busy: false, enabledRoleIds: ROLES.map(role => role.id) },
    myRole: { roleId: 'Fortuneteller', faction: 'good' },
    journal: [],
    nomination: {
      actorId: seatId(2), targetId: seatId(7),
      order: seats.map(seat => seat.id),
      cursor: 2,
      votes: { [seatId(1)]: true, [seatId(2)]: true },
      hands: { [seatId(3)]: { raised: true, useDeadVote: false }, [seatId(5)]: { raised: false, useDeadVote: false } },
    },
    voteResults: [{ actorId: seatId(2), targetId: seatId(7), votes: 2, ballots: { [seatId(1)]: true, [seatId(2)]: true } }],
    nominated: [seatId(7)],
    nominators: [seatId(2)],
    candidateId: seatId(7),
    voteThreshold: 4,
  };
}
