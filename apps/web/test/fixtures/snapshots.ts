import type { RoleDto, SnapshotDto } from '@ticktale/protocol';
import type { StorytellerSnapshot, RoomSnapshot, GameAdapter } from '../../src/features/game/model';
import type { UserProfile, RoomEntry } from '../../src/shared/types';
export const profile: UserProfile = { id: 'host', username: 'traveler', displayName: '钟楼旅人', email: 'traveler@example.com', createdAt: 1, recordsVisibility: 'public', role: 'user', tutorialSeen: true };
export const room: RoomEntry = { id: '731204', title: '鸦影镇 · 今夜无眠', viewer: 'storyteller', profile, mode: 'created' };
export const roles: RoleDto[] = [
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
export const setup = { deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, aiSpeech: { preset: 'balanced' }, script: { id: 'tb', name: '暗流涌动', roles: roles.map(role => role.id), minPlayers: 5, maxPlayers: 15 }, seatCount: 7, readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true, assignmentValid: true, canStart: true } } satisfies SnapshotDto['setup'];
export const personas = [
  { id: 'cold-recorder', nickname: '冷面书记' }, { id: 'haughty-miss', nickname: '傲娇小姐' },
  { id: 'lazy-slacker', nickname: '摸鱼懒鬼' }, { id: 'old-letter', nickname: '旧信使' },
  { id: 'pink-elf', nickname: '粉精灵' }, { id: 'smiling-fox', nickname: '笑面狐' },
  { id: 'timid-canary', nickname: '怯雀' },
];
export function networkSnapshot(): SnapshotDto { return { room: { id: room.id, title: room.title, status: 'lobby', hostId: 'host', storyteller: { kind: 'human', accountId: 'host' }, seatCount: 7, memberLimit: 20, version: 1, createdAt: 1, updatedAt: 1, spectatorVisibility: 'public', members: [{ accountId: 'host', displayName: profile.displayName, seat: null, joinedAt: 1 }, ...Array.from({ length: 7 }, (_, i) => ({ accountId: `p${i+1}`, displayName: `玩家${i+1}`, seat: i+1, joinedAt: 1 }))] }, roles, personas, serverTime: 1000, game: null, setup, configuration: { ...setup, rolePresets: [], pendingChoices: [] } }; }
export function hostSnapshot(patch: Partial<StorytellerSnapshot> = {}): StorytellerSnapshot {
 const seats: StorytellerSnapshot['seats'] = Array.from({ length: 7 }, (_, i) => ({ id: `s${i+1}`, number: i+1, playerId: `p${i+1}`, name: `玩家${i+1}`, online: true, alive: true, deadVoteUsed: false }));
 return { storytellerKind: 'human', deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, aiSpeech: { preset: 'balanced' }, viewer: 'storyteller', phase: 'night', dayStage: 'chat', round: 1, scriptId: 'tb', script: { ...setup.script, roles: roles.map(role => role.icon) }, roles, setupChoices: [],
 seats,
 roomMembers: seats.map(seat => ({ id: seat.playerId!, name: seat.name ?? '', seat: seat.number, host: false, storyteller: false, self: false })),
 personas,
 secretSeats: ['Washerwoman','Librarian','Investigator','Empath','Butler','Poisoner','Imp'].map((role, i) => ({ id: `s${i+1}`, trueRole: role, perceivedRole: role, trueFaction: i<5?'good':'evil', drunk: false, poisoned: false })),
 times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 3 }, paused: false, startedAt: 1, checklist: [{ text: '服务器已允许开场', done: true }],
 journal: [],  voteResults: [], nominated: [], nominators: [], candidateId: null,  queue: [],
 network: { connection: 'connected', busy: false, enabledRoleIds: roles.map(role => role.icon) }, ...patch };
}
export function playerSnapshot(patch: Partial<RoomSnapshot> = {}): RoomSnapshot { const { secretSeats: _, queue: __, ...base } = hostSnapshot(); return { ...base, viewer: 'player', selfSeatId: 's1', roomMembers: base.roomMembers.map(member => ({ ...member, self: member.seat === 1 })), myRole: { roleId: 'Washerwoman', faction: 'good' }, ...patch } as RoomSnapshot; }
export function snapshotStore(initial: RoomSnapshot) {
 let snapshot = initial; const listeners = new Set<() => void>(); const commands: Parameters<GameAdapter['dispatch']>[0][] = [];
 const adapter: GameAdapter = { getSnapshot: () => snapshot, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }, dispatch(command) { commands.push(command); }, clear() {}, dispose() { listeners.clear(); } };
 return { adapter, commands, replace(next: RoomSnapshot) { snapshot = next; listeners.forEach(listener => listener()); } };
}

export function targetAction(roleId = 'Fortuneteller', canAnswer = true): import('../../src/features/game/model').NightAction { return { id:'target-1',actorId:'s1',roleId,mode:'M3',stage:'choose',status:'active',canAnswer,targets:[],roleTargets:[],targetCount:2,roleCount:0,eligiblePlayers:['s1','s2','s3'],eligibleRoles:[],decision:{id:'target-1',kind:'choose',ownerSeat:1,actorSeat:1,roleId:'fortuneteller',type:'choosePlayer',prompt:'选择两名玩家',canAnswer,candidates:[1,2,3],min:2,max:2,roles:[],pairs:[],allowNone:false} }; }
export function pairAction(): import('../../src/features/game/model').NightAction { return { id:'pair-1',actorId:'s1',roleId:'Washerwoman',mode:'M1',stage:'decision',status:'active',canAnswer:true,targets:[],roleTargets:[],targetCount:0,roleCount:0,eligiblePlayers:[],eligibleRoles:[],decision:{id:'pair-1',kind:'storyteller',actorSeat:1,roleId:'washerwoman',type:'pairInformation',prompt:'确认组合信息',canAnswer:true,candidates:[2,4],min:1,max:1,roles:['librarian'],pairs:[{first:2,second:4,roles:['librarian']}],allowNone:false},informationChoice:{players:[null,null],roleId:null,eligiblePlayers:[['s2'],['s4']],eligiblePairs:[['s2','s4']],eligibleRoles:['Librarian'],ready:false} }; }

export function voteSnapshot(patch: Partial<StorytellerSnapshot> = {}): StorytellerSnapshot {return hostSnapshot({phase:'day',dayStage:'vote',deadline:10000,nomination:{actorId:'s2',targetId:'s7',order:['s1','s2','s3','s4','s5','s6','s7'],cursor:0,votes:{},hands:{}},...patch});}
